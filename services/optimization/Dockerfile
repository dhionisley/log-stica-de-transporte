# Production image for the OR Optimization Solver boundary (Python 3.12 non-root)
FROM python:3.12-slim AS runtime
WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1

COPY services/optimization/solver.py ./solver.py

RUN useradd --system --uid 10001 --no-create-home optimizer \
  && chown -R optimizer:optimizer /app

USER optimizer

HEALTHCHECK --interval=60s --timeout=5s --retries=3 \
  CMD python -c "import pathlib; assert pathlib.Path('/app/solver.py').exists()"

ENTRYPOINT ["python", "/app/solver.py"]
