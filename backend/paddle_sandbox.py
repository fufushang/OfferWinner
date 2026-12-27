"""Standalone loopback Paddle sandbox. Production server never imports this module."""
import os
import sqlite3
from contextlib import closing
from pathlib import Path

import server
from paddle_checkout import Checkout

PORT = 18746


class SandboxHandler(server.Handler):
    checkout = Checkout(live=False)


def sandbox_settings(folder):
    # Never use live configuration, shell evaluation or a credentials file in the checkout.
    names = {"PADDLE_SANDBOX_" + value for value in
             ("CLIENT_TOKEN", "API_KEY", "MONTHLY_PRICE", "QUARTERLY_PRICE", "PASS2H_PRICE", "WEBHOOK_SECRET")}
    config = folder / "sandbox.env"
    if config.is_file():
        for line in config.read_text(encoding="utf-8-sig").splitlines():
            key, sep, value = line.partition("=")
            if sep and key.strip() in names and value.strip():
                os.environ.setdefault(key.strip(), value.strip())
    history = folder / "sandbox.sqlite3"
    if history.is_file():
        with closing(sqlite3.connect(history.as_uri()+"?mode=ro",uri=True)) as db:
            if not db.execute("SELECT 1 FROM sqlite_master WHERE name='paddle_sandbox_orders'").fetchone():
                return
            for plan in ('monthly','quarterly','pass2h'):
                row = db.execute("""SELECT price FROM paddle_sandbox_orders WHERE plan=? AND state='active'
                                    ORDER BY created DESC LIMIT 1""", (plan,)).fetchone()
                if row:
                    os.environ.setdefault("PADDLE_SANDBOX_"+plan.upper()+"_PRICE",row[0])


if __name__ == "__main__":
    os.umask(0o077)
    if os.getenv("ACCOUNT_PUBLIC_ORIGIN") or os.getenv("ACCOUNT_DB"):
        raise SystemExit("Run without production account configuration.")
    folder = Path.home() / ".interview-paddle-sandbox"
    sandbox_settings(folder)
    if not os.environ.get("PADDLE_SANDBOX_API_KEY"):
        import sys
        from getpass import getpass
        if not sys.stdin.isatty():
            raise SystemExit("Missing sandbox configuration. See backend/PADDLE.md")
        os.environ["PADDLE_SANDBOX_API_KEY"] = getpass("Paddle sandbox API key (hidden): ").strip()
    for key in ("CLIENT_TOKEN", "MONTHLY_PRICE", "QUARTERLY_PRICE", "PASS2H_PRICE"):
        name = "PADDLE_SANDBOX_" + key
        if not os.environ.get(name):
            os.environ[name] = input(name + ": ").strip()
    server.DB = folder / ("affiliate-qa.sqlite3" if os.getenv("PADDLE_SANDBOX_AFFILIATE_QA") == "1" else "sandbox.sqlite3")
    server.DB.parent.mkdir(mode=0o700, exist_ok=True)
    server.initialize_database()
    SandboxHandler.checkout = Checkout(live=False)
    SandboxHandler.checkout.start(server.DB)
    with server.AccountServer(("127.0.0.1", PORT), SandboxHandler) as http:
        print(f"Sandbox only: http://localhost:{PORT}/en/pricing", flush=True)
        http.serve_forever()
