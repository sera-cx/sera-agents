from __future__ import annotations

from types import SimpleNamespace as NS

import anthropic

import fx402_paying_agent as agent


class FakeMessages:
    def __init__(self):
        self.calls = []

    def create(self, **kw):
        self.calls.append(kw)
        if len(self.calls) == 1:
            block = NS(type="tool_use", id="tu_1", input={"url": "http://seller/api/supplier-check"})
            return NS(stop_reason="tool_use", content=[block])
        return NS(stop_reason="end_turn", content=[NS(type="text", text="Active. Cost 15.6 USDT.")])


def test_loop_pays_through_tool_and_answers(monkeypatch, capsys):
    fake = FakeMessages()
    monkeypatch.setattr(anthropic, "Anthropic", lambda: NS(beta=NS(messages=fake)))
    monkeypatch.setattr(agent, "paid_fetch", lambda url, key, cap: '{"data": {"status": "active"}}')
    agent.run_agent("Is Kedai Runcit Ali registered?", "0x" + "11" * 32, agent.Decimal("25"))
    assert "Active" in capsys.readouterr().out
    first, second = fake.calls
    assert first["model"] == "claude-opus-5-5" and first["fallbacks"] == "default"
    tool_result = second["messages"][-1]["content"][0]
    assert tool_result["tool_use_id"] == "tu_1" and "active" in tool_result["content"]
