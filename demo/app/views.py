"""Intentionally insecure demo views: ShiftGuard's code analysis (Opengrep) must flag them."""

import pickle
import subprocess

from django.db import connection
from django.http import HttpResponse


def search(request):
    name = request.GET.get("name", "")
    with connection.cursor() as cursor:
        # SQL injection: the query is built with an f-string.
        cursor.execute(f"SELECT id, email FROM users WHERE name = '{name}'")
        rows = cursor.fetchall()
    return HttpResponse(str(rows))


def ping(request):
    host = request.GET.get("host", "localhost")
    # Command injection: user input reaches a shell.
    output = subprocess.run("ping -c 1 " + host, shell=True, capture_output=True, check=False)
    return HttpResponse(output.stdout)


def restore(request):
    # Insecure deserialization: pickle runs code embedded in the payload.
    state = pickle.loads(request.body)
    return HttpResponse(str(state))
