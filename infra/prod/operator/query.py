"""Runs one read-only query as the diagnostic login, which can read the diagnostic views and nothing else.

It sits beside the database, holds no password (AWS signs it in) and can call nothing else in AWS.
"""
import os
import ssl

import boto3
import pg8000.native

LOGIN = "overhype_diagnostics"
TLS = ssl.create_default_context(cafile=os.path.join(os.path.dirname(__file__), "rds.pem"))


def handler(event, context):
    token = boto3.client("rds").generate_db_auth_token(event["host"], 5432, LOGIN)
    database = pg8000.native.Connection(
        LOGIN, host=event["host"], database=os.environ["DATABASE_NAME"], password=token, ssl_context=TLS, timeout=25
    )
    try:
        database.run("START TRANSACTION READ ONLY")
        database.run("SET LOCAL statement_timeout = '20s'")
        rows = database.run(event["sql"])
        names = [column["name"] for column in database.columns or []]
        return {"columns": names, "rows": [[str(v) for v in row] for row in rows[:200]], "total": len(rows)}
    finally:
        database.close()
