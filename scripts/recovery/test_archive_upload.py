"""Offline tests. Run: python3 -B scripts/recovery/test_archive_upload.py"""

import hashlib
import io
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime, timezone
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch


loader = SourceFileLoader("uploader", str(Path(__file__).with_name("kaata-archive-upload")))
uploader = module_from_spec(spec_from_loader(loader.name, loader))
loader.exec_module(uploader)

BUCKET = "archive-test"
NOW = datetime(2026, 12, 3, 12, tzinfo=timezone.utc)


class StorageError(Exception):
    def __init__(self, status, code=None):
        super().__init__("secret-do-not-log")
        self.response = {"ResponseMetadata": {"HTTPStatusCode": status}}
        if code:
            self.response["Error"] = {"Code": code}


class FakeR2:
    def __init__(self):
        self.data = {}
        self.metadata = {}
        self.calls = []
        self.locked = set()
        self.meta = SimpleNamespace(events=self)
        self.before_sign = None

    def register(self, event, handler):
        assert event == "before-sign.s3.PutObject"
        self.before_sign = handler

    def _get(self, bucket, key, operation):
        assert bucket == BUCKET
        self.calls.append((operation, key))
        if key not in self.data:
            raise StorageError(404)
        return {"ContentLength": len(self.data[key]), "Metadata": self.metadata.get(key, {})}

    def head_object(self, Bucket, Key):
        return self._get(Bucket, Key, "head")

    def get_object(self, Bucket, Key):
        result = self._get(Bucket, Key, "get")
        return dict(result, Body=io.BytesIO(self.data[Key]))

    def put_object(self, Bucket, Key, Body, ContentLength, Metadata):
        request = SimpleNamespace(headers={})
        self.before_sign(request=request)
        assert request.headers["If-None-Match"] == "*"
        assert Bucket == BUCKET
        self.calls.append(("put", Key))
        if Key in self.data:
            raise StorageError(412)
        data = Body if isinstance(Body, bytes) else Body.read()
        assert len(data) == ContentLength
        self.data[Key] = data
        self.metadata[Key] = Metadata

    def get_paginator(self, operation):
        assert operation == "list_objects_v2"
        return SimpleNamespace(paginate=self.list_pages)

    def list_pages(self, Bucket, Prefix):
        assert Bucket == BUCKET
        self.calls.append(("list", Prefix))
        for key in sorted(self.data):
            if key.startswith(Prefix):
                yield {"Contents": [{"Key": key}]}

    def delete_object(self, Bucket, Key):
        assert Bucket == BUCKET
        self.calls.append(("delete", Key))
        if Key in self.locked:
            raise StorageError(409, "ObjectLockedByBucketPolicy")
        self.data.pop(Key, None)
        self.metadata.pop(Key, None)


class UploadTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)
        sdk = Mock()
        sdk.client.return_value = FakeR2()
        options = Mock(OPTION_DEFAULTS={"request_checksum_calculation": None})
        with patch.dict(sys.modules, {"boto3": sdk, "botocore.config": SimpleNamespace(Config=options)}):
            self.r2 = uploader.create_client({
                "account_id": "a" * 32, "bucket": BUCKET,
                "access_key_id": "fake-key", "secret_access_key": "fake-secret",
            })
        self.assertEqual(sdk.client.call_args.kwargs["endpoint_url"],
                         "https://" + "a" * 32 + ".r2.cloudflarestorage.com")
        self.errors = io.StringIO()

    def dump(self, date="20261202", data=b"encrypted", relative=False):
        name = "kaata-" + date + "T044503Z.dump.gpg"
        path = self.directory / name
        path.write_bytes(data)
        marker = hashlib.sha256(data).hexdigest().encode() + b"  "
        marker += (name.encode() if relative else os.fsencode(path)) + b"\n"
        path.with_name(name + ".sha256").write_bytes(marker)
        return ("monthly/" if date.endswith("01") else "daily/") + name

    def run_job(self):
        with redirect_stderr(self.errors), redirect_stdout(io.StringIO()):
            return uploader.upload_recent(self.r2, BUCKET, self.directory, NOW)

    def test_readback_once_before_marker_then_idempotent(self):
        key = self.dump(data=b"x" * (2 * uploader.CHUNK + 31))
        marker = key + ".sha256"
        self.assertEqual(self.run_job(), 0)
        self.assertEqual(self.r2.calls, [
            ("get", marker), ("head", key), ("put", key),
            ("get", key), ("put", marker), ("get", marker),
        ])
        self.r2.calls.clear()
        self.assertEqual(self.run_job(), 0)
        self.assertEqual(self.r2.calls, [("get", marker), ("head", key)])

    def test_utc_monthly_only_and_recent_filter(self):
        first = self.dump("20261201", relative=True)
        daily = self.dump("20261130")
        self.dump("20261101")
        self.dump("20261204")
        (self.directory / "kaata-20261203T044503Z.dump.gpg").write_bytes(b"pending")
        self.assertEqual(self.run_job(), 0)
        self.assertEqual(set(self.r2.data), {first, daily, first + ".sha256", daily + ".sha256"})

    def test_missing_marker_resume_without_replacing_archive(self):
        key = self.dump()
        self.r2.data[key] = b"encrypted"
        self.assertEqual(self.run_job(), 0)
        self.assertEqual([k for op, k in self.r2.calls if op == "put"], [key + ".sha256"])

    def test_keeps_three_across_prefixes_and_does_not_reupload_older_snapshots(self):
        older = [self.dump(date) for date in ("20261127", "20261128", "20261129")]
        for key in older:
            self.r2.data[key] = b"encrypted"
            self.r2.data[key + ".sha256"] = b"marker"
        retained = [self.dump(date) for date in ("20261130", "20261201", "20261202")]
        self.r2.data["monthly/unrelated"] = b"ignore"
        self.r2.data["daily/kaata-20261203T110000Z.dump.gpg"] = b"newer"
        locked = older[-1]
        self.r2.locked.add(locked + ".sha256")

        self.assertEqual(self.run_job(), 0)
        self.assertEqual([key for op, key in self.r2.calls if op == "delete"],
                         [older[0] + ".sha256", older[0], older[1] + ".sha256", older[1],
                          locked + ".sha256"])
        self.assertEqual(set(self.r2.data),
                         {key for archive in [*retained, locked] for key in (archive, archive + ".sha256")}
                         | {"monthly/unrelated", "daily/kaata-20261203T110000Z.dump.gpg"})
        self.r2.locked.clear()
        self.r2.calls.clear()
        self.assertEqual(self.run_job(), 0)
        self.assertNotIn(locked, self.r2.data)
        self.assertFalse(any(op == "put" for op, _ in self.r2.calls))

    def test_pruning_waits_for_three_verified_archives(self):
        old = "daily/kaata-20261125T044503Z.dump.gpg"
        self.r2.data[old] = b"encrypted"
        self.dump("20261130")
        self.dump("20261201")
        self.assertEqual(self.run_job(), 0)
        new = self.dump("20261202")
        (self.directory / Path(new).name).write_bytes(b"bad")
        self.assertEqual(self.run_job(), 1)
        self.assertIn(old, self.r2.data)
        self.assertFalse(any(op in ("list", "delete") for op, _ in self.r2.calls))

    def test_no_matching_completed_backups_fails(self):
        self.dump("20261101")
        self.assertEqual(self.run_job(), 1)
        self.assertFalse(self.r2.calls)

    def test_corruption_or_truncation_prevents_marker(self):
        key = self.dump()
        for damaged in (b"corrupted", b"short"):
            with self.subTest(damaged=damaged):
                self.r2.data.clear()
                original = self.r2.get_object
                def damaged_read(Bucket, Key):
                    result = original(Bucket, Key)
                    result["Body"] = io.BytesIO(damaged)
                    return result
                with patch.object(self.r2, "get_object", damaged_read):
                    self.assertEqual(self.run_job(), 1)
                    self.assertNotIn(key + ".sha256", self.r2.data)

    def test_existing_conflicts_and_orphan_markers_fail_closed(self):
        key = self.dump()
        marker = key + ".sha256"
        correct = (self.directory / Path(marker).name).read_bytes()
        for existing in ({marker: b"bad"}, {marker: correct}, {key: b"corrupted"}, {key: b"x"}):
            with self.subTest(keys=list(existing)):
                self.r2.data = existing.copy()
                self.assertEqual(self.run_job(), 1)
                self.assertEqual(self.r2.data, existing)
        self.assertFalse(any(op == "put" for op, _ in self.r2.calls))

    def test_lost_success_retry_with_locked_objects_checks_both_objects(self):
        key = self.dump()
        original = self.r2.put_object

        def lost_success(**kwargs):
            original(**kwargs)
            raise StorageError(409)

        with patch.object(self.r2, "put_object", lost_success):
            self.assertEqual(self.run_job(), 0)
        self.assertEqual(self.r2.calls.count(("get", key)), 1)
        self.assertEqual(self.r2.calls[-1], ("get", key + ".sha256"))

    def test_failed_marker_retries_without_replacing_verified_data(self):
        key = self.dump()
        original = self.r2.put_object

        def failed_marker(**kwargs):
            if kwargs["Key"].endswith(".sha256"):
                raise StorageError(503)
            original(**kwargs)

        with patch.object(self.r2, "put_object", failed_marker):
            self.assertEqual(self.run_job(), 1)
        self.assertEqual(set(self.r2.data), {key})
        self.assertEqual(self.run_job(), 0)
        self.assertEqual(self.r2.calls.count(("put", key)), 1)
        self.assertEqual(set(self.r2.data), {key, key + ".sha256"})

    def test_one_bad_backup_does_not_block_another(self):
        old = self.dump("20261201")
        new = self.dump("20261202")
        (self.directory / Path(new).name).write_bytes(b"bad")
        self.assertEqual(self.run_job(), 1)
        self.assertEqual(set(self.r2.data), {old, old + ".sha256"})

    def test_concurrent_conflict_does_not_overwrite(self):
        key = self.dump()
        original = self.r2.put_object
        def race(**kwargs):
            self.r2.data[key] = b"corrupted"
            original(**kwargs)
        with patch.object(self.r2, "put_object", race):
            self.assertEqual(self.run_job(), 1)
        self.assertEqual(self.r2.data, {key: b"corrupted"})

    def test_local_bad_hash_and_unsafe_marker(self):
        key = self.dump()
        path = self.directory / Path(key).name
        path.write_bytes(b"corrupted")
        self.assertEqual(self.run_job(), 1)
        marker = path.with_name(path.name + ".sha256")
        marker.write_bytes(hashlib.sha256(b"corrupted").hexdigest().encode() + b"  ../other\n")
        self.assertEqual(self.run_job(), 1)
        self.assertFalse(self.r2.data)

    def test_permission_error_never_treated_as_missing_or_printed(self):
        self.dump()
        with patch.object(self.r2, "head_object", side_effect=StorageError(403)):
            self.assertEqual(self.run_job(), 1)
        self.assertNotIn("secret-do-not-log", self.errors.getvalue())
        self.assertFalse(self.r2.data)

    def test_config_rejects_excess_permissions_wrong_owner_or_account(self):
        path = self.directory / "r2.json"
        raw = ('{"account_id":"' + "a" * 32 + '","bucket":"archive-test",'
               '"access_key_id":"fake","secret_access_key":"fake"}')
        path.write_text(raw)
        for owner, mode in ((1, 0o600), (0, 0o640), (0, 0o600)):
            info = SimpleNamespace(st_uid=owner, st_mode=0o100000 | mode, st_size=len(raw))
            with patch.object(uploader.os, "fstat", return_value=info):
                if owner == 0 and mode == 0o600:
                    self.assertEqual(uploader.read_config(path)["bucket"], BUCKET)
                    path.write_text(raw.replace("a" * 32, "bad.host"))
                with self.assertRaises(ValueError):
                    uploader.read_config(path)


if __name__ == "__main__":
    unittest.main()
