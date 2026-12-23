"""Optional Firebase identity for the two write endpoints."""

from threading import Lock

import firebase_admin
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from firebase_admin import auth
from firebase_admin.exceptions import FirebaseError
from google.auth.exceptions import GoogleAuthError

from app import config

_bearer = HTTPBearer(auto_error=False)
_init_lock = Lock()


def _firebase_app() -> firebase_admin.App:
    if not config.FIREBASE_PROJECT_ID:
        raise HTTPException(503, "Sign-in verification is unavailable.")
    with _init_lock:
        try:
            return firebase_admin.get_app("repoarena")
        except ValueError:
            return firebase_admin.initialize_app(
                options={"projectId": config.FIREBASE_PROJECT_ID},
                name="repoarena",
            )


def current_uid(credentials: HTTPAuthorizationCredentials | None = Depends(_bearer)) -> str | None:
    # A sync dependency keeps certificate retrieval off the event loop.
    if not config.AUTH_ENABLED:
        return None

    unauthorized = HTTPException(
        status_code=401, detail="Sign in again to continue.", headers={"WWW-Authenticate": "Bearer"}
    )
    if credentials is None:
        raise unauthorized

    app = _firebase_app()
    try:
        claims = auth.verify_id_token(credentials.credentials, app=app)
    except (auth.InvalidIdTokenError, ValueError):
        raise unauthorized from None
    except (FirebaseError, GoogleAuthError):
        raise HTTPException(503, "Sign-in verification is unavailable.") from None

    uid = claims.get("uid")
    if not isinstance(uid, str) or not uid.strip():
        raise unauthorized
    return uid
