"""OS-protected device sessions and opt-in desktop sign-in credentials."""

import ctypes as c
import sys


def mac(uid, mode, value=b""):
    sec = c.CDLL("/System/Library/Frameworks/Security.framework/Security")
    cf = c.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
    from host_platform import REGION
    suffix = ".login.v1" if uid.startswith("login-") else ".sessions.v1"
    label = (REGION["keychain"] + suffix).encode("ascii")
    user = uid.encode("ascii")
    length = c.c_uint32()
    ptr = c.c_void_p()
    item = c.c_void_p()
    args = (None, len(label), label, len(user), user)
    err = sec.SecKeychainFindGenericPassword(
        *args, c.byref(length), c.byref(ptr), c.byref(item)
    )
    if err == -25300:
        if mode == "put":
            if sec.SecKeychainAddGenericPassword(*args, len(value), value, None) != 0:
                raise OSError()
        return b""
    if err != 0:
        raise OSError()
    try:
        if mode == "get":
            return c.string_at(ptr, length.value)
        if mode == "delete":
            err = sec.SecKeychainItemDelete(item)
        if mode == "put":
            err = sec.SecKeychainItemModifyAttributesAndData(
                item, None, len(value), value
            )
        if err:
            raise OSError()
        return b""
    finally:
        sec.SecKeychainItemFreeContent(None, ptr)
        cf.CFRelease(item)


def windows(data, protect):
    class Blob(c.Structure):
        _fields_ = [("size", c.c_uint32), ("data", c.c_void_p)]

    buf = c.create_string_buffer(data)
    original = Blob(len(data), c.addressof(buf))
    dest = Blob()
    fn = (
        c.windll.crypt32.CryptProtectData
        if protect
        else c.windll.crypt32.CryptUnprotectData
    )
    if not fn(c.byref(original), None, None, None, None, 1, c.byref(dest)):
        raise OSError()
    try:
        return c.string_at(dest.data, dest.size)
    finally:
        c.windll.kernel32.LocalFree(c.c_void_p(dest.data))


def save(uid, token):
    if sys.platform == "win32":
        return windows(token.encode(), True)
    if sys.platform == "darwin":
        mac(uid, "put", token.encode())
        return b"mac"
    raise OSError()


def get(uid, wrapped):
    if not wrapped:
        return ""
    if sys.platform == "win32":
        return windows(wrapped, False).decode()
    if sys.platform == "darwin":
        return mac(uid, "get").decode()
    return ""


def forget(uid):
    if sys.platform == "darwin":
        mac(uid, "delete")
