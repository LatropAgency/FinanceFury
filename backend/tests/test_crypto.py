import pytest
from app.services.crypto import TokenDecryptError, decrypt_token, encrypt_token


def test_encrypt_decrypt_roundtrip():
    token = "ya29.a-censored-refresh-token"
    encrypted = encrypt_token(token)
    assert encrypted is not None
    assert encrypted != token
    assert decrypt_token(encrypted) == token


def test_encrypt_decrypt_none_passthrough():
    assert encrypt_token(None) is None
    assert decrypt_token(None) is None


def test_decrypt_garbage_raises_token_decrypt_error():
    # Must raise (not silently return None) so failures are loud.
    with pytest.raises(TokenDecryptError):
        decrypt_token("not-a-valid-fernet-token")