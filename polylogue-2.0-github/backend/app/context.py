"""Estimate context size in tokens."""

import re


def estimate_tokens(messages):
    total = 0
    for message in messages:
        text = message["content"]
        wide = len(re.findall(r"[^\x00-\x7f]", text))
        total += 4 + (len(text) - wide + 3) // 4 + (3 * wide + 1) // 2
    return total
