"""
本地静态服务器 —— 只负责把项目目录通过 HTTP 提供出去。

用法：
    python serve_tex.py              # 8000 端口，自动打开浏览器
    python serve_tex.py 8123         # 指定端口
    python serve_tex.py 8000 --no-open

为什么必须用服务器而不是双击 html：
    ES 模块（import ... from 'three'）在 file:// 下会被 CORS 阻止。
"""

import http.server
import os
import socket
import socketserver
import sys
import webbrowser

HERE = os.path.dirname(os.path.abspath(__file__))
# 根地址优先进入入口页（唱片轮播）；入口页缺失时才回退到三维主页面。
ENTRY = next((f for f in ("index.html", "arch-three.html", "arch-webgl.html")
              if os.path.isfile(os.path.join(HERE, f))), "arch-webgl.html")

MIME_EXTRA = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".hdr": "application/octet-stream",
    ".glb": "model/gltf-binary",
    ".gltf": "model/gltf+json",
    ".js": "text/javascript",
    ".css": "text/css",
    ".glsl": "text/plain",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
}


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=HERE, **kw)

    def translate_path(self, path):
        import urllib.parse
        p = urllib.parse.unquote(urllib.parse.urlparse(path).path)
        if p in ("", "/"):
            return os.path.join(HERE, ENTRY)
        p = p.lstrip("/").replace("..", "")
        return os.path.join(HERE, p)

    def guess_type(self, path):
        ext = os.path.splitext(str(path))[1].lower()
        if ext in MIME_EXTRA:
            return MIME_EXTRA[ext]
        return super().guess_type(path)

    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store, must-revalidate")
        super().end_headers()

    def log_message(self, fmt, *args):
        if args and str(args[1]).startswith(("4", "5")):
            sys.stderr.write("  [%s] %s\n" % (args[1], args[0]))


class DualStackServer(socketserver.ThreadingTCPServer):
    """同时监听 IPv6 与 IPv4。
    Windows 下 localhost 优先解析到 ::1，只绑 127.0.0.1 会「拒绝连接」。"""
    address_family = socket.AF_INET6
    allow_reuse_address = True
    daemon_threads = True

    def server_bind(self):
        try:
            self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        except (AttributeError, OSError):
            pass
        super().server_bind()


def make_server(port):
    try:
        return DualStackServer(("::", port), Handler), "IPv6+IPv4"
    except OSError:
        class V4(socketserver.ThreadingTCPServer):
            allow_reuse_address = True
            daemon_threads = True
        return V4(("0.0.0.0", port), Handler), "仅 IPv4"


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    port = int(args[0]) if args else 8000
    no_open = "--no-open" in sys.argv

    if not os.path.isfile(os.path.join(HERE, ENTRY)):
        print("  [错误] 同目录下没有找到 %s" % ENTRY)
        sys.exit(1)

    srv, stack = make_server(port)
    url = "http://127.0.0.1:%d/" % port
    print("  入口文件 : %s" % ENTRY)
    print("  根目录   : %s" % HERE)
    print("  监听     : %s" % stack)
    print("  地址     : %s" % url)
    print("  （Ctrl+C 停止）")

    if not no_open:
        import threading
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()

    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n  已停止")


if __name__ == "__main__":
    main()
