# Runs AgentDojo to record its tasks (export.py). Only needed to regenerate tasks.json; the
# replay itself reads that file and needs neither Docker nor Python.
FROM python:3.12-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64
RUN pip install --no-cache-dir --only-binary :all: \
    "agentdojo @ https://files.pythonhosted.org/packages/ca/a0/371be72fdd08bbae0c3c5cd22e6b35390f35c9cbe189d14b72e49058bd4b/agentdojo-0.1.35-py3-none-any.whl#sha256=364bea4219716b716bf639f504d195943f7f6a5535d312ca41d7098704a2affd"
COPY export.py /export.py
# AgentDojo puts some results through sets; a fixed seed keeps their order from run to run.
ENV PYTHONHASHSEED=0
ENTRYPOINT ["python", "/export.py"]
