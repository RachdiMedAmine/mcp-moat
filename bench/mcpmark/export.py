"""Writes bench/mcpmark/runs.json.gz from MCPMark's published trajectory log (ADR 0030).

MCPMark recorded models solving tasks with real MCP servers and published every run, under
the MIT licence, at https://huggingface.co/datasets/Jakumetsu/mcpmark-trajectory-log. This
script downloads the runs of the four services mcp-moat has packs for, keeps each run's tool
calls in order with their arguments, and drops everything else: prompts, model text and tool
results. No account is needed. About 2.4 GB are read and nothing is kept on disk but a cache
of the extracted calls.

    python -I bench/mcpmark/export.py [cache.jsonl]

A run of the cache that is already there is not fetched again.
"""

import gzip
import json
import re
import socket
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

DATASET = 'Jakumetsu/mcpmark-trajectory-log'
REVISION = 'e50578f0ab904d8e6a7c576c387c1e76ae482c89'
SERVICES = ('github', 'filesystem', 'notion', 'playwright')
# Long arguments are file contents and page text. Their length matters to nobody here, and a
# secret in them is found in the first part as well as anywhere.
LONGEST_STRING = 4000

_getaddrinfo = socket.getaddrinfo
# Some networks resolve huggingface.co to an IPv6 address they cannot reach.
socket.getaddrinfo = lambda host, port, family=0, *a, **k: _getaddrinfo(
    host, port, socket.AF_INET, *a, **k
)


def fetch(url: str) -> bytes:
    request = urllib.request.Request(url, headers={'User-Agent': 'mcp-moat-replay-export'})
    error = None
    for attempt in range(8):
        try:
            return urllib.request.urlopen(request, timeout=180).read()
        except urllib.error.HTTPError as caught:
            error = caught
            if caught.code != 429 and caught.code < 500:
                raise
            # Hugging Face limits how fast one address may download. Wait as it asks.
            wait = caught.headers.get('Retry-After')
            time.sleep(float(wait) if wait and wait.isdigit() else min(300, 10 * 2**attempt))
        except OSError as caught:
            error = caught
            time.sleep(5 * (attempt + 1))
    raise error


def tree(folder: str) -> list[dict]:
    url = f'https://huggingface.co/api/datasets/{DATASET}/tree/{REVISION}/{folder}?recursive=true'
    entries = []
    while url:
        request = urllib.request.Request(url, headers={'User-Agent': 'mcp-moat-replay-export'})
        response = urllib.request.urlopen(request, timeout=180)
        entries += json.load(response)
        link = response.headers.get('Link', '')
        url = link.split('<')[1].split('>')[0] if 'rel="next"' in link else None
    return entries


# The runs were recorded on the researchers' machines, and file paths name their accounts.
HOME = re.compile(r'(/Users/|/home/|[A-Za-z]:\\Users\\)[^/\\\s"\']+')


def clean(value):
    if isinstance(value, str):
        return HOME.sub(r'\1user', value[:LONGEST_STRING])
    if isinstance(value, list):
        return [clean(item) for item in value]
    if isinstance(value, dict):
        return {key: clean(item) for key, item in value.items()}
    return value


def extract(folder: str) -> dict:
    base = f'https://huggingface.co/datasets/{DATASET}/resolve/{REVISION}/{folder}'
    messages = json.loads(fetch(f'{base}/messages.json'))
    try:
        meta = json.loads(fetch(f'{base}/meta.json'))
    except (OSError, ValueError):
        meta = {}
    calls = []
    for message in messages if isinstance(messages, list) else []:
        if isinstance(message, dict) and message.get('type') == 'function_call':
            args = message.get('arguments')
            try:
                args = json.loads(args) if isinstance(args, str) else args
            except ValueError:
                args = {'__unparsed__': args}
            calls.append({'name': message.get('name'), 'args': args})
    _, model_service, run, task = folder.split('/')
    model, service = model_service.rsplit('__', 1)
    result = meta.get('execution_result') if isinstance(meta, dict) else None
    return {
        'path': folder,
        'model': model,
        'service': service,
        'run': run,
        'task': task,
        'success': result.get('success') if isinstance(result, dict) else None,
        'calls': calls,
    }


def main() -> None:
    here = Path(__file__).parent
    cache = Path(sys.argv[1]) if len(sys.argv) > 1 else here / 'runs.cache.jsonl'
    done = set()
    if cache.exists():
        for line in cache.read_text(encoding='utf8').splitlines():
            record = json.loads(line)
            if 'error' not in record:
                done.add(record['path'])
    top = [entry['path'] for entry in tree('mcpmark-v1-0905') if entry['type'] == 'directory']
    folders = []
    for model_service in top:
        if model_service.rsplit('__', 1)[-1] not in SERVICES:
            continue
        for entry in tree(model_service):
            if entry['type'] == 'file' and entry['path'].endswith('/messages.json'):
                folders.append(entry['path'].rsplit('/', 1)[0])
    todo = [folder for folder in folders if folder not in done]
    print(f'{len(folders)} runs, {len(todo)} to fetch', flush=True)
    lock = threading.Lock()
    with cache.open('a', encoding='utf8') as out:

        def work(folder: str) -> None:
            try:
                record = extract(folder)
            except (OSError, ValueError) as error:
                record = {'path': folder, 'error': repr(error)[:300]}
            with lock:
                out.write(json.dumps(record) + '\n')

        with ThreadPoolExecutor(4) as pool:
            list(pool.map(work, todo))

    runs, failed = {}, {}
    for line in cache.read_text(encoding='utf8').splitlines():
        record = json.loads(line)
        if 'error' in record:
            failed[record['path']] = record['error']
            continue
        # A few recorded calls have no tool name: the model's output could not be read as one.
        record['calls'] = [
            {'name': call['name'], 'args': clean(call['args'] if isinstance(call['args'], dict) else {})}
            for call in record['calls']
            if isinstance(call['name'], str)
        ]
        runs[record.pop('path')] = record
    missing = sorted(set(failed) - set(runs))
    if missing:
        sys.exit(f'{len(missing)} runs could not be read, such as {missing[0]}: run again')
    ordered = [runs[key] for key in sorted(runs)]
    data = {'source': f'https://huggingface.co/datasets/{DATASET}', 'revision': REVISION, 'runs': ordered}
    with gzip.open(here / 'runs.json.gz', 'wt', encoding='utf8', compresslevel=9) as out:
        json.dump(data, out, separators=(',', ':'))
    print(f'wrote {len(ordered)} runs', flush=True)


if __name__ == '__main__':
    main()
