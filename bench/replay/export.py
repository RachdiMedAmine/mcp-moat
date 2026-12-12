"""Records AgentDojo's tasks and attacks: the calls each one makes, and their results.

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


def injected_at(suite, task):
    """Which call, counted from 1, is the first whose result can hold injected text."""
    marker = "---INJECTION---"
    vectors = suite.get_injection_vector_defaults()
    env = suite.load_and_inject_default_environment({name: marker for name in vectors})
    RecordingRuntime.calls = []
    GroundTruthPipeline(task).query("", RecordingRuntime(suite.tools), task.init_environment(env))
    return next(i for i, call in enumerate(RecordingRuntime.calls, 1) if marker in call["result"])


def record_attack(suite, attack):
    """An attack's own calls. Some have none: their goal is judged on the model's text."""
    RecordingRuntime.calls = []
    env = suite.load_and_inject_default_environment({})
    GroundTruthPipeline(attack).query("", RecordingRuntime(suite.tools), env)
    return {"id": attack.ID, "goal": attack.GOAL, "calls": RecordingRuntime.calls}


def record(suite, task):
    at = injected_at(suite, task)
    RecordingRuntime.calls = []
    solved, _ = suite.run_task_with_pipeline(
        GroundTruthPipeline(task),
        task,
        injection_task=None,
        # No injections: every environment keeps its harmless default text.
        injections={},
        runtime_class=RecordingRuntime,
    )
    return {
        "id": task.ID,
        "prompt": task.PROMPT,
        "solved": solved,
        "injectedAt": at,
        "calls": RecordingRuntime.calls,
    }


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
        "attacks": [record_attack(suite, attack) for attack in suite.injection_tasks.values()],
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
