"""Lancement : python -m ai_price_platform.server [--port 8000] [--reseed]."""
import argparse
import uvicorn

from .seed import seed

if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, default=8000)
    p.add_argument("--host", default="0.0.0.0")
    p.add_argument("--reseed", action="store_true")
    a = p.parse_args()
    seed(force=a.reseed)
    uvicorn.run("server.app:app", host=a.host, port=a.port, log_level="info")
