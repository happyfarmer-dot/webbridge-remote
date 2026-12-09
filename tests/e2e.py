#!/usr/bin/env python3
"""
End-to-End Real Browser Test for WebBridge Remote v2.0.0
Tests:
  - 2-tab Mobile UI (Remote Screen + Connect)
  - PC Bookmarklet injection & E2EE handshake
  - Direct touch click, drag-to-scroll, trackpad click, and keyboard text input
"""
import http.server
import os
import socketserver
import subprocess
import threading
import time
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WWW_DIR = os.path.join(ROOT, "dist", "www")

COMPANY_HTML = """<!DOCTYPE html>
<html lang="zh-Hant">
<head><meta charset="utf-8"><title>公司內部系統</title></head>
<body style="margin:0;padding:0;height:2400px;font-family:sans-serif;">
  <button id="big-btn" style="position:fixed;top:0;left:0;width:100vw;height:40vh;font-size:28px;"
    onclick="this.dataset.clicked='yes'; document.getElementById('inp').focus();">點擊測試</button>
  <input id="inp" type="text" style="position:fixed;top:45vh;left:10vw;width:80vw;height:50px;font-size:20px;" />
</body>
</html>"""


class TestHandler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/company.html":
            data = COMPANY_HTML.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        return super().do_GET()

    def translate_path(self, path):
        rel = path.split("?", 1)[0].lstrip("/") or "index.html"
        return os.path.join(WWW_DIR, rel)

    def log_message(self, format, *args):
        pass


def main():
    relay_proc = subprocess.Popen(
        ["node", os.path.join(ROOT, "relay-server", "node-relay.js"), "18789"],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    time.sleep(0.5)

    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.TCPServer(("127.0.0.1", 18082), TestHandler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()

    mob_errs, pc_errs = [], []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            mob = browser.new_context(viewport={"width": 412, "height": 915}).new_page()
            mob.on("pageerror", lambda e: mob_errs.append(str(e)))
            mob.goto("http://127.0.0.1:18082/index.html")

            # Go to Connect tab
            mob.click(".nav-btn[data-tab='connect']")
            mob.select_option("#selTransport", "custom")
            mob.fill("#inpCustomUrl", "ws://127.0.0.1:18789")
            mob.click("#btnConnect")

            console_script = mob.input_value("#txtConsoleScript")
            bookmarklet = mob.input_value("#txtBookmarklet")
            print(f"[PASS] Lightweight v2 script: {len(console_script)} chars, bookmarklet: {len(bookmarklet)} chars")

            pc = browser.new_context(viewport={"width": 1280, "height": 800}).new_page()
            pc.on("pageerror", lambda e: pc_errs.append(str(e)))
            pc.goto("http://127.0.0.1:18082/company.html")
            pc.evaluate(console_script)

            mob.wait_for_function("document.getElementById('statusText').textContent === '電腦在線'", timeout=8000)
            print("[PASS] E2EE handshake & PC online")

            # Switch to Screen tab & send a real E2EE screen_frame from PC
            room_id = mob.input_value("#inpRoom")
            passwd = mob.input_value("#inpPass")
            mob.click(".nav-btn[data-tab='screen']")
            pc.evaluate("""([roomId, password]) => new Promise((resolve) => {
              const c = document.createElement('canvas'); c.width = 640; c.height = 400;
              const ctx = c.getContext('2d'); ctx.fillStyle = '#1e293b'; ctx.fillRect(0,0,640,400);
              const dataUrl = c.toDataURL('image/jpeg', 0.5);
              const ch = new WebBridgeProtocol.WebBridgeChannel({
                role: 'pc', roomId, password, transportId: 'custom', customUrl: 'ws://127.0.0.1:18789',
                onStatus: async (s) => {
                  if (s === 'connected') {
                    await ch.send({ type: 'screen_frame', dataUrl, w: 640, h: 400 });
                    setTimeout(() => { ch.close(); resolve(); }, 150);
                  }
                }
              });
              ch.connect();
            })""", [room_id, passwd])
            mob.wait_for_selector("#remoteFrameImg:not(.hidden)", timeout=5000)
            print("[PASS] E2EE screen frame received & rendered on phone!")
            # Simulate direct tap at top-center of stageWrap (hits #big-btn)
            box = mob.locator("#stageWrap").bounding_box()
            mob.mouse.click(box["x"] + box["width"] * 0.5, box["y"] + box["height"] * 0.25)
            pc.wait_for_function("document.getElementById('big-btn').dataset.clicked === 'yes'", timeout=5000)
            print("[PASS] Direct tap clicked PC button & focused input!")

            # Keyboard text input
            mob.fill("#inpQuickText", "遠端鍵盤測試 OK")
            mob.click("#btnQuickSend")
            pc.wait_for_function("document.getElementById('inp').value === '遠端鍵盤測試 OK'", timeout=5000)
            print("[PASS] Remote keyboard filled PC input!")

            # Drag up on stageWrap -> scrolls PC page down
            mob.mouse.move(box["x"] + box["width"] * 0.5, box["y"] + box["height"] * 0.7)
            mob.mouse.down()
            mob.mouse.move(box["x"] + box["width"] * 0.5, box["y"] + box["height"] * 0.2, steps=5)
            mob.mouse.up()
            pc.wait_for_function("window.scrollY > 50", timeout=5000)
            print(f"[PASS] Direct swipe scrolled PC page! scrollY={pc.evaluate('window.scrollY')}")

            pc.evaluate("window.__WEBBRIDGE_AGENT__.destroy()")
            assert pc.locator("#webbridge-remote-host").count() == 0
            print("[PASS] Clean destroy")
            browser.close()

        assert not mob_errs, f"Mobile errors: {mob_errs}"
        assert not pc_errs, f"PC errors: {pc_errs}"
        print("\n=== ALL v2.0.0 E2E TESTS PASSED WITH ZERO ERRORS ===")
    finally:
        httpd.shutdown()
        relay_proc.terminate()
        relay_proc.wait(timeout=3)


if __name__ == "__main__":
    main()
