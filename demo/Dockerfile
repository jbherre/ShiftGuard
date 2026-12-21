# Intentionally insecure Dockerfile (demo only)
FROM python:latest

ADD https://example.com/setup.sh /tmp/setup.sh

WORKDIR /app
COPY app/ /app/
RUN pip install -r requirements.txt

EXPOSE 22 8000
CMD ["python", "-m", "http.server", "8000"]
