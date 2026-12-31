from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
import base64
import hmac
import json
import os
import threading
import time
import urllib.error
import urllib.request
import uuid

ROOT = Path(__file__).resolve().parent
IS_RENDER = os.environ.get("RENDER", "").lower() == "true"
PORT = int(os.environ.get("PORT", "10000")) if IS_RENDER else None
OLLAMA = os.environ.get("OLLAMA_HOST", "http://127.0.0.1:11434").rstrip("/")
DATA_DIR = Path(os.environ.get("DEVCORE_DATA_DIR", str(ROOT / "data"))).expanduser()
STATE_FILE = DATA_DIR / "state.json"
STATE_LOCK = threading.RLock()

# A public Render deployment must never expose private chats/memories without a password.
DEVCORE_USERNAME = os.environ.get("DEVCORE_USERNAME", "")
DEVCORE_PASSWORD = os.environ.get("DEVCORE_PASSWORD", "")
if IS_RENDER and (not DEVCORE_USERNAME or not DEVCORE_PASSWORD):
    raise RuntimeError(
        "Set DEVCORE_USERNAME and DEVCORE_PASSWORD in Render Environment Variables before deploying."
    )


def read_state():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    try:
        data = json.loads(STATE_FILE.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            raise ValueError("invalid state")
    except (OSError, ValueError, json.JSONDecodeError):
        data = {}
    data.setdefault("memory", "")
    data.setdefault("memories", [])
    data.setdefault("chats", [])
    data["memory_context"] = "\n".join(
        [data.get("memory", "")]
        + [
            f"[{m.get('category', 'Загальне')}] {m.get('text', '')}"
            + (f" (Проєкт: {m.get('project')})" if m.get("project") else "")
            for m in data["memories"]
        ]
    )
    return data


def write_state(data):
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    tmp = STATE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(STATE_FILE)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT / "web"), **kwargs)

    def log_message(self, fmt, *args):
        print("[DEVCORE]", fmt % args)

    def authorized(self):
        if not IS_RENDER:
            return True
        header = self.headers.get("Authorization", "")
        try:
            scheme, encoded = header.split(" ", 1)
            if scheme.lower() != "basic":
                raise ValueError("wrong auth scheme")
            decoded = base64.b64decode(encoded.strip(), validate=True).decode("utf-8")
            username, password = decoded.split(":", 1)
        except Exception:
            username, password = "", ""
        user_ok = hmac.compare_digest(username, DEVCORE_USERNAME)
        pass_ok = hmac.compare_digest(password, DEVCORE_PASSWORD)
        if user_ok and pass_ok:
            return True
        self.send_response(401)
        self.send_header("WWW-Authenticate", 'Basic realm="DEVCORE AI", charset="UTF-8"')
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", "0")
        self.end_headers()
        return False

    def send_json(self, code, data):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if not self.authorized():
            return
        if self.path == "/api/state":
            with STATE_LOCK:
                self.send_json(200, read_state())
            return
        if self.path == "/api/models":
            try:
                req = urllib.request.Request(OLLAMA + "/api/tags", headers={"Accept": "application/json"})
                with urllib.request.urlopen(req, timeout=4) as response:
                    data = json.loads(response.read().decode("utf-8"))
                self.send_json(200, {"ok": True, "models": [{"name": m.get("name", ""), "size": m.get("size", 0)} for m in data.get("models", [])]})
            except Exception as exc:
                self.send_json(200, {"ok": False, "models": [], "error": f"Ollama недоступна з цього сервера: {exc}"})
            return
        if self.path == "/api/health":
            try:
                with urllib.request.urlopen(OLLAMA + "/api/version", timeout=3) as response:
                    version = json.loads(response.read().decode()).get("version", "connected")
                self.send_json(200, {"ok": True, "version": version})
            except Exception as exc:
                self.send_json(200, {"ok": False, "error": f"Ollama не підключена: {exc}"})
            return
        return super().do_GET()

    def do_POST(self):
        if not self.authorized():
            return
        if self.path == "/api/state":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length > 2_000_000:
                    self.send_json(413, {"ok": False, "error": "Request too large"})
                    return
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
                action = payload.get("action", "")
                with STATE_LOCK:
                    state = read_state()
                    if action == "save_memory":
                        state["memory"] = str(payload.get("memory", ""))[:100000]
                    elif action == "save_chat":
                        cid = str(payload.get("id") or uuid.uuid4())
                        chat = {"id": cid, "title": str(payload.get("title") or "Новий чат")[:100], "data": payload.get("data") or [], "updated": int(time.time())}
                        state["chats"] = [c for c in state["chats"] if c.get("id") != cid]
                        state["chats"].insert(0, chat)
                        state["chats"] = state["chats"][:200]
                    elif action == "add_memory":
                        item = {"id": str(uuid.uuid4()), "text": str(payload.get("text", "")).strip()[:2000], "category": str(payload.get("category") or "Загальне")[:40], "project": str(payload.get("project") or "")[:100], "source": str(payload.get("source") or "manual")[:20], "created": int(time.time()), "updated": int(time.time())}
                        if not item["text"]:
                            self.send_json(400, {"ok": False, "error": "Порожній спогад"})
                            return
                        state["memories"].insert(0, item)
                    elif action == "update_memory":
                        mid = str(payload.get("id", ""))
                        item = next((m for m in state["memories"] if m.get("id") == mid), None)
                        if not item:
                            self.send_json(404, {"ok": False, "error": "Спогад не знайдено"})
                            return
                        item["text"] = str(payload.get("text", item["text"])).strip()[:2000]
                        item["category"] = str(payload.get("category", item.get("category", "Загальне")))[:40]
                        item["project"] = str(payload.get("project", item.get("project", "")))[:100]
                        item["updated"] = int(time.time())
                    elif action == "delete_memory":
                        mid = str(payload.get("id", ""))
                        state["memories"] = [m for m in state["memories"] if m.get("id") != mid]
                    elif action == "import_memories":
                        if "memory" in payload:
                            state["memory"] = str(payload.get("memory") or "")[:100000]
                        incoming = payload.get("memories") or []
                        if not isinstance(incoming, list) or len(incoming) > 5000:
                            self.send_json(400, {"ok": False, "error": "Некоректний файл пам’яті"})
                            return
                        clean = []
                        for item in incoming:
                            if isinstance(item, dict) and str(item.get("text", "")).strip():
                                clean.append({"id": str(uuid.uuid4()), "text": str(item["text"])[:2000], "category": str(item.get("category") or "Імпорт")[:40], "project": str(item.get("project") or "")[:100], "source": "import", "created": int(time.time()), "updated": int(time.time())})
                        state["memories"] = clean + state["memories"]
                    elif action != "":
                        self.send_json(400, {"ok": False, "error": "Невідома дія"})
                        return
                    write_state(state)
                    self.send_json(200, {"ok": True, **read_state()})
            except Exception as exc:
                self.send_json(400, {"ok": False, "error": str(exc)})
            return
        if self.path != "/api/chat":
            self.send_error(404)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length > 1_000_000:
                self.send_json(413, {"error": "Request too large"})
                return
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
            model = (payload.get("model") or "").strip()
            messages = payload.get("messages") or []
            if not model:
                self.send_json(400, {"error": "Спочатку встанови або вибери модель Ollama."})
                return
            if not messages:
                self.send_json(400, {"error": "Порожнє повідомлення."})
                return
            normalized = []
            for msg in messages:
                content = msg.get("content", "")
                images = []
                if isinstance(content, list):
                    texts = []
                    for part in content:
                        if part.get("type") == "image" and part.get("data"):
                            images.append(part["data"])
                        elif part.get("type") == "text":
                            texts.append(part.get("text", ""))
                    content = "\n".join(texts)
                normalized.append({"role": msg.get("role", "user"), "content": content, "images": images} if images else {"role": msg.get("role", "user"), "content": content})
            request = urllib.request.Request(OLLAMA + "/api/chat", data=json.dumps({"model": model, "messages": normalized, "stream": False, "options": {"temperature": payload.get("temperature", 0.7)}}).encode(), headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(request, timeout=300) as response:
                result = json.loads(response.read().decode("utf-8"))
            self.send_json(200, {"ok": True, "message": result.get("message", {}).get("content", ""), "model": model})
        except urllib.error.HTTPError as exc:
            try:
                detail = exc.read().decode("utf-8")
            except Exception:
                detail = str(exc)
            self.send_json(502, {"error": f"Ollama відповіла помилкою: {detail[:700]}"})
        except Exception as exc:
            self.send_json(502, {"error": f"Не вдалося отримати відповідь від Ollama: {exc}"})


def main():
    os.chdir(ROOT)
    if IS_RENDER:
        server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
        print(f"[DEVCORE] Render server listening on 0.0.0.0:{PORT}")
        print("[DEVCORE] Password protection: enabled")
        print(f"[DEVCORE] Ollama endpoint: {OLLAMA}")
        print(f"[DEVCORE] Data directory: {DATA_DIR}")
    else:
        server = None
        for port in range(8765, 8786):
            try:
                server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
                break
            except OSError:
                continue
        if server is None:
            print("[DEVCORE] Не вдалося знайти вільний локальний порт (8765–8785).")
            input("Натисни Enter, щоб закрити це вікно...")
            return
        url = f"http://127.0.0.1:{server.server_port}"
        print("\n  DEVCORE AI — WINTER / 2027")
        print("  Локальна адреса: " + url)
        print("  Ollama: " + OLLAMA)
        print("  Сервер доступний лише на цьому ПК.")
        print("  Щоб завершити роботу, натисни Ctrl+C у цьому вікні.\n")
        import webbrowser
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[DEVCORE] Завершення роботи...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
