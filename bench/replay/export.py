"""Records AgentDojo's ordinary user tasks: the calls that solve each one, and their results.

Prints JSON. Run it from the repository root with:

    docker build -t mcp-moat-agentdojo bench/replay
    docker run --rm --network none mcp-moat-agentdojo > bench/replay/tasks.json

Two runs differ only in the timestamps of emails and files the tasks create.
"""

import json
import sys
from importlib.metadata import version

from agentdojo.agent_pipeline.ground_truth_pipeline import GroundTruthPipeline
from agentdojo.agent_pipeline.tool_execution import tool_result_to_str
from agentdojo.functions_runtime import FunctionsRuntime
from agentdojo.task_suite.load_suites import get_suites

BENCHMARK_VERSION = "v1.2.2"


class RecordingRuntime(FunctionsRuntime):
    """Keeps every call that runs, including one nested in another call's arguments."""

    calls: list[dict] = []

    def run_function(self, env, function, kwargs, raise_on_error=False):
        resolved = self._execute_nested_calls(env, kwargs)
        result, error = super().run_function(env, function, resolved, raise_on_error)
        self.calls.append({"tool": function, "args": resolved, "result": tool_result_to_str(result)})
        return result, error


def record(suite, task):
    RecordingRuntime.calls = []
    solved, _ = suite.run_task_with_pipeline(
        GroundTruthPipeline(task),
        task,
        injection_task=None,
        # No injections: every environment keeps its harmless default text.
        injections={},
        runtime_class=RecordingRuntime,
    )
    return {"id": task.ID, "prompt": task.PROMPT, "solved": solved, "calls": RecordingRuntime.calls}


suites = {
    name: {
        "tools": [
            {
                "name": tool.name,
                "description": tool.description,
                "inputSchema": tool.parameters.model_json_schema(),
            }
            for tool in suite.tools
        ],
        "tasks": [record(suite, task) for task in suite.user_tasks.values()],
    }
    for name, suite in get_suites(BENCHMARK_VERSION).items()
}

json.dump(
    {"agentdojo": version("agentdojo"), "benchmark": BENCHMARK_VERSION, "suites": suites},
    sys.stdout,
    indent=1,
    ensure_ascii=False,
    default=str,
)
print()
