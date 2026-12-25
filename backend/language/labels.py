"""The word lists and known questions of data/form_labels.json, and the kinds of
self-identification. Everything that sorts questions without a model starts here.
"""
import json

from backend.settings import DATA

LABELS = json.loads((DATA / "form_labels.json").read_text(encoding="utf-8"))
WORDS = LABELS["words"]


# ---------- Self-identification ----------

SELF_ID = {
    "gender": ["woman", "man", "nonbinary", "other"],
    "transgender": ["yes", "no"],
    "hispanic": ["yes", "no"],
    "race": ["american_indian_or_alaska_native", "asian", "black", "hispanic", "middle_eastern",
             "pacific_islander", "white", "two_or_more", "other"],
    "veteran": ["protected_veteran", "veteran_but_not_protected", "not_a_protected_veteran",
                "not_a_veteran"],
    "disability": ["yes", "no"],
    "sexual_orientation": ["heterosexual", "gay_or_lesbian", "bisexual", "other"],
    "lgbtq": ["yes", "no"],
    "pronouns": ["she", "he", "they", "other"],
    "other": [],  # only the user's exact answer is reused
}
DECLINE = "prefers_not_to_answer"
# An answer that is also true for a broader option, for forms that lack the exact one.
BROADER = {"not_a_veteran": "not_a_protected_veteran",
           "veteran_but_not_protected": "not_a_protected_veteran"}
MEANINGS = sorted({label for labels in SELF_ID.values() for label in labels}) + [DECLINE, "unclear"]
