import hashlib
import os
import pickle
import subprocess

import requests
import yaml


def handler(user, cursor, app, data):
    # ruleid: sg-py-code-injection
    eval(user)
    # ok: sg-py-code-injection
    eval("1 + 1")

    # ruleid: sg-py-command-injection
    subprocess.run("ls " + user, shell=True)
    # ruleid: sg-py-command-injection
    os.system(f"ping {user}")
    # ok: sg-py-command-injection
    subprocess.run(["ls", user])
    # ok: sg-py-command-injection
    os.system("uptime")

    # ruleid: sg-py-sql-injection
    cursor.execute(f"SELECT * FROM users WHERE name = '{user}'")
    # ruleid: sg-py-sql-injection
    cursor.execute("SELECT * FROM users WHERE name = '%s'" % user)
    # ok: sg-py-sql-injection
    cursor.execute("SELECT * FROM users WHERE name = %s", (user,))

    # ruleid: sg-py-insecure-deserialization
    pickle.loads(data)
    # ruleid: sg-py-insecure-deserialization
    yaml.load(data)
    # ok: sg-py-insecure-deserialization
    yaml.safe_load(data)
    # ok: sg-py-insecure-deserialization
    yaml.load(data, Loader=yaml.SafeLoader)

    # ruleid: sg-py-tls-verification-disabled
    requests.get("https://internal", verify=False)
    # ok: sg-py-tls-verification-disabled
    requests.get("https://internal")

    # ruleid: sg-py-weak-hash
    hashlib.md5(data)
    # ok: sg-py-weak-hash
    hashlib.md5(data, usedforsecurity=False)
    # ok: sg-py-weak-hash
    hashlib.sha256(data)

    # ruleid: sg-py-flask-debug
    app.run(debug=True)
    # ok: sg-py-flask-debug
    app.run(host="127.0.0.1")
