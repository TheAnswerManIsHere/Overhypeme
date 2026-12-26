"""The production operator: the only things Claude does in production without David.

A request names one action from MENU. Anything else is refused. What an action finds goes to
its own stream in the private log, named by the request. It is never replied, raised or
printed: AWS returns all three to the caller on request, and the caller's output is public.
"""
import json
import os
import time

import boto3

CLUSTER, SERVICE, DATABASE = os.environ["CLUSTER"], os.environ["SERVICE"], os.environ["DATABASE"]
SCRATCH = os.environ["SCRATCH"]
MAX_COUNT = int(os.environ["MAX_COUNT"])


class Refused(Exception):
    pass


def update(**change):
    service = boto3.client("ecs").update_service(cluster=CLUSTER, service=SERVICE, **change)["service"]
    return {"count": service["desiredCount"], "release": service["taskDefinition"]}


def restart():
    return update(forceNewDeployment=True)


def resize(count):
    if type(count) is not int or not 1 <= count <= MAX_COUNT:
        raise Refused(f"The count must be a whole number from 1 to {MAX_COUNT}.")
    return update(desiredCount=count)


def rollback():
    """Only the approved release writes this record, so only it decides what can be gone back to."""
    record = json.loads(boto3.client("ssm").get_parameter(Name=os.environ["RELEASE"])["Parameter"]["Value"])
    if not record.get("rollback_to"):
        raise Refused("No earlier release is marked as working with the database as it is now.")
    return update(taskDefinition=record["rollback_to"])


def query(database, sql):
    endpoint = boto3.client("rds").describe_db_instances(DBInstanceIdentifier=database)["DBInstances"][0].get("Endpoint")
    if not endpoint:
        raise Refused("The database is not ready yet. Ask again in a few minutes.")
    reply = boto3.client("lambda").invoke(
        FunctionName=os.environ["QUERY"], Payload=json.dumps({"host": endpoint["Address"], "sql": sql})
    )
    result = json.loads(reply["Payload"].read())
    if "FunctionError" in reply:
        raise Refused(f"The query failed: {result.get('errorMessage')}")
    return result


def diagnose(sql):
    return query(DATABASE, sql)


def restore_start():
    """AWS refuses this while an earlier scratch copy exists."""
    restored = boto3.client("rds").restore_db_instance_to_point_in_time(
        SourceDBInstanceIdentifier=DATABASE,
        TargetDBInstanceIdentifier=SCRATCH,
        UseLatestRestorableTime=True,
        DBInstanceClass=os.environ["SCRATCH_CLASS"],
        DBSubnetGroupName=os.environ["SUBNET_GROUP"],
        VpcSecurityGroupIds=[os.environ["SCRATCH_SECURITY_GROUP"]],
        MultiAZ=False,
        PubliclyAccessible=False,
        DeletionProtection=False,
        EnableIAMDatabaseAuthentication=True,
        Tags=[{"Key": "overhype-data", "Value": "disposable"}],
    )["DBInstance"]
    return {"status": restored["DBInstanceStatus"]}


def restore_check():
    return query(SCRATCH, os.environ["RESTORE_CHECK"])


def restore_remove():
    removed = boto3.client("rds").delete_db_instance(
        DBInstanceIdentifier=SCRATCH, SkipFinalSnapshot=True, DeleteAutomatedBackups=True
    )["DBInstance"]
    return {"status": removed["DBInstanceStatus"]}


MENU = {
    "restart": restart,
    "resize": resize,
    "rollback": rollback,
    "diagnose": diagnose,
    "restore-start": restore_start,
    "restore-check": restore_check,
    "restore-remove": restore_remove,
}


def handler(event, context):
    reply = {"ok": False, "recorded": False, "id": context.aws_request_id}
    log = {"logGroupName": os.environ["ANSWERS"], "logStreamName": f"answer/{context.aws_request_id}"}
    logs = boto3.client("logs")
    try:
        logs.create_log_stream(**log)  # first, so nothing is done without a place for its answer
    except Exception:
        return reply
    try:
        request = dict(event)
        action = MENU.get(request.pop("action", None))
        if not action:
            raise Refused(f"Not on the menu. It offers: {', '.join(MENU)}.")
        result = action(**request)
        reply["ok"] = True
    except Exception as error:
        result = f"{type(error).__name__}: {error}"
    try:
        answer = json.dumps({"request": event, "ok": reply["ok"], "result": result}, default=str)
        if len(answer) > 1_000_000:  # AWS stores at most 1 MiB in one entry
            answer = "[cut to the first million characters] " + answer[:1_000_000]
        logs.put_log_events(**log, logEvents=[{"timestamp": int(time.time() * 1000), "message": answer}])
        reply["recorded"] = True
    except Exception:
        pass  # the reply says the answer was not recorded
    return reply
