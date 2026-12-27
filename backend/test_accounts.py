"""Account and simulated billing acceptance against a running test instance."""
import json
import os
import secrets
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen


class AccountFlow(unittest.TestCase):
    def call(self, path, token=None, data=None, status=200):
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = "Bearer " + token
        request = Request(os.environ.get("ACCOUNT_TEST_ORIGIN", "http://127.0.0.1:18745") + "/" + path,
                          data=json.dumps(data).encode() if data is not None else None, headers=headers)
        try:
            response = urlopen(request, timeout=8)
        except HTTPError as error:
            response = error
        with response:
            result = json.load(response)
            self.assertEqual(response.status, status, result)
            return result

    def test_account_identity_is_stable_until_deleted(self):
        data = {"email": "scope-" + secrets.token_hex(8) + "@example.invalid",
                "password": secrets.token_urlsafe()}
        first = self.call("register", data=data)
        try:
            self.assertRegex(first["accountId"], r"^[a-f0-9]{32}$")
            self.assertEqual(self.call("account", first["token"])["accountId"], first["accountId"])
            self.assertEqual(self.call("login", data=data)["accountId"], first["accountId"])
        finally:
            self.call("delete-account", first["token"], {"password": data["password"]})
        self.call("account", first["token"], status=401)
        second = self.call("register", data=data)
        self.addCleanup(self.call, "delete-account", second["token"], {"password": data["password"]})
        self.assertNotEqual(first["accountId"], second["accountId"])

    def test_account_lifecycle(self):
        password = secrets.token_urlsafe()
        def register(code=""):
            email = "acceptance-" + secrets.token_hex(8) + "@example.invalid"
            token = self.call("register", data={"email":email,"password":password,"market":"cn","referral":code})["token"]
            return email, token
        owner, a = register()
        self.addCleanup(self.call, "delete-account", a, {"password":password})
        code = self.call("affiliate",a)["code"]
        email, b = register(code)
        cleanup = {"password":password}
        self.addCleanup(self.call, "delete-account", b, cleanup)
        spare = self.call("login",data={"email":email,"password":password})["token"]
        self.call("change-password",b,{"password":password,"newPassword":password+"!"})
        cleanup["password"] += "!"
        self.call("account",spare,status=401)
        self.call("login",data={"email":email,"password":password},status=401)
        self.assertEqual(self.call("account",b)["email"],email)
        self.call("demo-usage",b,{"requestId":secrets.token_hex(16)},403)
        history = []
        self.assertEqual(self.call("billing",b)["history"],history)
        for plan, price in [("monthly",29900),("lifetime",79900)]:
            payload = {"plan":plan,"requestId":secrets.token_hex(16)}
            order = self.call("demo-checkout",b,payload)
            self.assertEqual(order["amountCents"],price)
            self.assertEqual(order,self.call("demo-checkout",b,payload))
            self.assertEqual([item["plan"] for item in self.call("billing",b)["history"]],history)
            confirm = {"order":order["order"]}
            self.call("demo-confirm",a,confirm,404)
            state = self.call("demo-confirm",b,confirm)
            self.assertEqual(self.call("demo-confirm",b,confirm),state)
            statement = self.call("billing",b)
            entries = statement.pop("history")
            history.insert(0,plan)
            self.assertEqual(statement,state)
            self.assertEqual([item["plan"] for item in entries],history)
            self.assertTrue(all(item["confirmedAt"] > 0 for item in entries))
            self.assertEqual(self.call("billing",a)["history"],[])
            use = {"requestId":secrets.token_hex(16)}
            used = self.call("demo-usage",b,use)
            self.assertEqual(used["credits"],999 if plan=="monthly" else None)
            self.assertEqual(used,self.call("demo-usage",b,use))
        self.assertEqual(self.call("affiliate",a)["demoCommissionCents"],21960)
        ticket = self.call("support-ticket",b,{"message":"Acceptance check"})
        self.assertEqual(self.call("support",b)["tickets"][0]["id"],ticket["id"])
        reply = {"id": ticket["id"], "message": "Acceptance follow-up", "requestId": secrets.token_hex(16)}
        self.call("support-reply", a, reply, 404)
        self.call("support-reply", b, reply)
        self.call("support-reply", b, reply)
        events = self.call("support", b)["tickets"][0]["events"]
        self.assertEqual([event["message"] for event in events], [reply["message"]])
        self.call("support", spare, status=401)
        self.call("delete-account",b,{"password":password},401)


if __name__ == "__main__":
    unittest.main()
