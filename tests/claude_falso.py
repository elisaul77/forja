#!/usr/bin/env python3
"""Un Claude Code de mentira para las pruebas del motor (ADR 0056): mismas opciones, mismos mensajes, sin red."""
import json
import os
import signal
import sys
import time

a = sys.argv[1:]


def sale(**d):
    print(json.dumps(d), flush=True)


def trozo(**e):
    sale(type="stream_event", event=e)


def opcion(nombre):
    return a[a.index(nombre) + 1] if nombre in a else None


if a[:2] == ["auth", "login"]:
    print("If the browser didn't open, visit:\nhttps://claude.ai/oauth/authorize?prueba=1\nPaste code here if prompted > ", flush=True)
    if sys.stdin.readline().strip() != "codigo-bueno":
        sys.exit(1)
    with open(os.path.join(os.environ["CLAUDE_CONFIG_DIR"], ".credentials.json"), "w") as f:
        f.write("{}")
    sys.exit(0)
if "--input-format" in a:
    sys.stdin.readline()
    sale(type="control_response", response={"response": {"models": [
        {"value": "opus", "resolvedModel": "claude-opus-9", "displayName": "Opus 9", "supportedEffortLevels": ["low", "high"]},
        {"value": "viejo", "resolvedModel": "claude-viejo", "displayName": "Viejo", "overflow": True}], "account": {"email": "no@debe.salir"}}})
    sys.exit(0)

texto = sys.stdin.read()
if opcion("--resume") == "00000000-0000-0000-0000-000000000000":
    sys.exit("No conversation found with session ID")
if "sin sesion" in texto:
    sale(type="system", subtype="init", model="claude-opus-9", session_id="11111111-1111-1111-1111-111111111111")
    sale(type="assistant", error="authentication_failed", message={})
    sale(type="result", subtype="success", is_error=True, result="Failed to authenticate", session_id="11111111-1111-1111-1111-111111111111")
    sys.exit(1)
sesion = opcion("--session-id") or opcion("--resume")
sale(type="system", subtype="init", model="claude-opus-9", session_id=sesion)
trozo(type="content_block_start", content_block={"type": "thinking"})
trozo(type="content_block_delta", delta={"type": "thinking_delta", "thinking": "Primero miro lo que hay. Después levanto la ba"})
if "piensa" in texto:
    time.sleep(0.5)
trozo(type="content_block_start", content_block={"type": "text", "text": ""})
trozo(type="content_block_delta", delta={"type": "text_delta", "text": "Voy con **ello**."})
trozo(type="content_block_start", content_block={"type": "tool_use", "name": "mcp__forja__ejecutar_script"})
trozo(type="content_block_delta", delta={"type": "input_json_delta", "partial_json": '{"codigo": "from build123d import *\\nresultado = Bo'})
if "espera" in texto:
    signal.signal(signal.SIGINT, lambda *_: sys.exit(130))
    time.sleep(30)
trozo(type="content_block_stop")
sale(type="user", message={})
sale(type="rate_limit_event", rate_limit_info={"unifiedWindows": {"five_hour": {"utilization": 0.25, "resetsAt": 5}}})
trozo(type="content_block_start", content_block={"type": "text", "text": ""})
trozo(type="content_block_delta", delta={"type": "text_delta", "text": f"Listo con {opcion('--model')} y {opcion('--effort')}."})
sale(type="result", subtype="success", is_error=False, result="Listo.", session_id=sesion)
