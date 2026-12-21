"""Minimal demo app. The vulnerabilities live in the dependency versions, not here."""

from django.http import HttpResponse


def index(_request):
    return HttpResponse("ShiftGuard demo")
