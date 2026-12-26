"""Turns an AWS alarm into a Claude session and a phone alert that says whether the session started."""

import json
import os
import urllib.parse
import urllib.request

import boto3


def post(url, body, headers=None):
    with urllib.request.urlopen(urllib.request.Request(url, body, headers or {}), timeout=30) as answer:
        return json.load(answer)


def handler(event, context):
    secret = json.loads(boto3.client("secretsmanager").get_secret_value(SecretId=os.environ["SECRET"])["SecretString"])
    alarm = event["detail"]
    text = f"{alarm['configuration'].get('description') or alarm['alarmName']}\n\nAlarm {alarm['alarmName']} at {event['time']}: {alarm['state']['reason']}"
    try:
        session = post(
            secret["claude_url"],
            json.dumps({"text": text}).encode(),
            {
                "Authorization": f"Bearer {secret['claude_token']}",
                "Content-Type": "application/json",
                "anthropic-version": "2023-06-01",
                "anthropic-beta": "experimental-cc-routine-2026-04-01",
            },
        )["claude_code_session_url"]
        outcome, link = "Claude is looking into it.", {"url": session, "url_title": "Open Claude's session"}
    except Exception as error:  # the phone alert matters more when Claude cannot start
        print(f"No Claude session: {error!r}")
        outcome, link = "Claude could NOT be started.", {}
    message = {
        "token": secret["pushover_token"],
        "user": secret["pushover_user"],
        "title": "Overhype.me alarm",
        "message": f"{text}\n\n{outcome}",
        "priority": 1,
        **link,
    }
    post("https://api.pushover.net/1/messages.json", urllib.parse.urlencode(message).encode())
    print(f"Phone alert sent. {outcome}")
