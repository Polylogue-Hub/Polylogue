import json
import os
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from unittest import TestCase, skipUnless

from polylogue_runner.remote import remote_id

FIXTURES = Path(__file__).parent / "fixtures/remotes.json"


class RemoteIdTests(TestCase):
    def test_network_addresses(self):
        for url, expected in json.loads(FIXTURES.read_text(encoding="utf8")):
            with self.subTest(url=url):
                self.assertEqual(remote_id(url), expected)

    def test_local_repository_is_hashed_and_never_reported(self):
        with TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            origin = root / "Origin Repo.git"
            origin.mkdir()
            clone = root / "member-a"
            clone.mkdir()
            ident = remote_id(str(origin))
            self.assertRegex(ident, r"^local:[0-9a-f]{12}$")
            spellings = [str(origin), str(origin) + os.sep, origin.as_posix(), origin.as_uri(),
                         "file://localhost" + origin.as_uri()[len("file://"):]]
            for spelling in spellings:
                with self.subTest(spelling=spelling):
                    self.assertEqual(remote_id(spelling), ident)
            # A clone records the remote relative to itself; both clones must still agree.
            self.assertEqual(remote_id("../Origin Repo.git", clone), ident)
            self.assertNotEqual(remote_id("../Origin Repo.git", root), ident)
            self.assertNotEqual(remote_id(str(root / "other.git")), ident)
            for part in (root.name, "Origin", "origin", "member"):
                self.assertNotIn(part, ident)

    @skipUnless(os.name == "nt", "Windows path spelling")
    def test_windows_spellings_of_one_path_agree(self):
        with TemporaryDirectory() as folder:
            origin = Path(folder).resolve() / "origin.git"
            origin.mkdir()
            ident = remote_id(str(origin))
            self.assertEqual(remote_id(str(origin).upper()), ident)
            self.assertEqual(remote_id(str(origin).replace("\\", "/")), ident)
            self.assertEqual(remote_id("file:///" + origin.as_posix().upper()), ident)
            # A drive letter is a path, not an SSH host called "c".
            self.assertTrue(re.fullmatch(r"local:[0-9a-f]{12}", remote_id(r"C:\repos\project.git")))
            self.assertTrue(remote_id("C:/repos/project.git").startswith("local:"))

    @skipUnless(os.name != "nt", "POSIX path spelling")
    def test_posix_paths_keep_their_case(self):
        self.assertNotEqual(remote_id("/srv/git/Project.git"), remote_id("/srv/git/project.git"))
        self.assertTrue(remote_id("/srv/git/project.git").startswith("local:"))
