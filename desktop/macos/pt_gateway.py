"""Cloudflare device admission."""

def headers(ctx, token=None):
    return {"Authorization": "Bearer " + token} if token else {}
