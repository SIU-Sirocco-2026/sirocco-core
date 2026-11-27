# SPDX-License-Identifier: Apache-2.0
"""Ứng dụng thử Core qua urllib và thư viện chuẩn Python."""
import hashlib
import json
import os
from pathlib import Path
import sys
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import uuid4


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def api(path, data=None, operation=None, token=None, status=200):
    origin = os.environ["CORE_API_URL"]
    parsed = urlsplit(origin)
    loopback = parsed.hostname in ("localhost", "127.0.0.1", "::1")
    if (parsed.scheme != "https" and not (parsed.scheme == "http" and loopback)
            or parsed.path != "/api/core/connector" or parsed.username is not None
            or parsed.query or parsed.fragment):
        raise ValueError("CORE_API_URL phải là HTTPS hoặc HTTP loopback và trỏ đến /api/core/connector")
    headers = {"Authorization": "Bearer " + (token if token is not None else os.environ["CORE_CONNECTOR_TOKEN"]),
               "X-Core-Contract-Version": "2.0"}
    if operation:
        headers["X-Core-Operation-Id"] = operation
    if data is not None:
        headers["Content-Type"] = "application/json"
    request = Request(origin + path, headers=headers, data=json.dumps(data).encode("utf-8") if data is not None else None)
    try:
        with build_opener(NoRedirect).open(request, timeout=20) as response:
            assert response.status == status, (path, response.status)
            return json.load(response)
    except HTTPError as error:
        assert error.code == status, (path, error.code, error.read().decode("utf-8", "replace"))
        return {"httpStatus": error.code}


def workflow(operation, op_id=None, **payload):
    return api("/workflow", {"operation": operation, **payload}, op_id)["data"]


def deploy(xml_file):
    xml = Path(xml_file).read_text(encoding="utf-8")
    digest = hashlib.sha256(xml.encode("utf-8")).hexdigest()
    return api("/deployments", {"name": "report-check-" + digest[:24], "xml": xml}, digest + "_deploy")


def execute(definition):
    client_id = os.environ["CORE_CLIENT_ID"]
    contract = api("/contract")
    assert contract["clientId"] == client_id
    assert "workflow.deploy.supported-bpmn" not in contract["capabilities"]
    assert workflow("definitions.list")["data"]
    ref = "report-" + uuid4().hex
    process = workflow("processes.start", ref + "-start", definitionId=definition,
                       businessKey=ref, variables={"reviewer": "internal-review"})
    process_id = process["id"]
    tasks = workflow("tasks.list", processId=process_id)["data"]
    assert len(tasks) == 1 and tasks[0]["assignee"] == "internal-review"
    task_id = tasks[0]["id"]
    completion = ref + "-complete"
    payload = {"taskId": task_id, "variables": {"reportChecked": True}}
    first = workflow("tasks.complete", completion, **payload)
    assert workflow("tasks.complete", completion, **payload) == first
    conflict = api("/workflow", {"operation": "tasks.complete", "taskId": task_id,
                                  "variables": {"reportChecked": False}}, completion, status=409)
    journal = api("/operations/" + completion)
    assert journal["state"] == "applied" and journal["resource"]["processId"] == process_id
    assert journal["resource"]["taskId"] == task_id
    assert [x["id"] for x in workflow("processes.finished", processId=process_id)["data"]] == [process_id]
    ended = workflow("tasks.ended", processId=process_id, taskId=task_id)["data"]
    assert len(ended) == 1 and ended[0]["id"] == task_id and ended[0]["endTime"] and not ended[0]["deleteReason"]
    denied = api("/deployments", {"name": "unavailable-permission", "xml": ""}, status=403)
    result = {"clientId": client_id, "definitionId": definition, "reference": ref, "processId": process_id,
              "taskId": task_id, "journal": journal["state"], "sameReplay": True, "changedPayload": conflict["httpStatus"],
              "deployDenied": denied["httpStatus"]}
    if os.getenv("CORE_TEST_OTHER_TOKEN"):
        other = os.environ["CORE_TEST_OTHER_TOKEN"]
        read = api("/workflow", {"operation": "tasks.list", "processId": process_id}, token=other, status=404)
        history = api("/operations/" + completion, token=other, status=404)
        result["crossAppStatus"] = [read["httpStatus"], history["httpStatus"]]
    return result


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Chạy Python với kiểm tra assert được bật.")
    command, *args = sys.argv[1:]
    if command == "contract":
        result = {"clientId": api("/contract")["clientId"], "definitions": workflow("definitions.list")["data"]}
    elif command == "deploy":
        result = deploy(*args)
    elif command == "run":
        result = execute(*args)
    else:
        raise SystemExit("Dùng: contract | deploy <BPMN> | run <definitionId>")
    print(json.dumps(result, ensure_ascii=True))
