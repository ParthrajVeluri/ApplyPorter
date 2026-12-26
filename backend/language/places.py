"""Countries, states and cities as people write them."""
from functools import cache

from babel import Locale

from backend.language.text import phrase, words


@cache
def country_codes():
    """{name of a country: its code}."""
    names = {phrase(name): code for code, name in Locale("en").territories.items() if len(code) == 2 and code.isalpha()}
    names.update({" usa ": "US", " us ": "US", " u s ": "US", " u s a ": "US", " united states of america ": "US",
                  " uk ": "GB", " great britain ": "GB", " england ": "GB", " scotland ": "GB"})
    return names


def countries_in(text):
    """The codes of the countries that a text names."""
    parts, codes = words(text), country_codes()
    longest = max(len(name.split()) for name in codes)
    found = {codes[name] for size in range(1, longest + 1) for i in range(len(parts) - size + 1)
             if len(name := phrase(" ".join(parts[i:i + size]))) > 4 and name in codes}
    # Two letters only count in capitals, because of "join us".
    capitals = {"".join(c for c in w if c.isalnum()) for w in text.split()}
    return found | {code for short, code in (("US", "US"), ("UK", "GB")) if short in capitals}


@cache
def country_names():
    """The names of all countries."""
    names = {phrase(name) for code, name in Locale("en").territories.items()
             if len(code) == 2 and code.isalpha() and len(name) > 3}
    return names - {" island "} | {" usa ", " uae "}


def names_a_country(text):
    """Whether a question says which country it is about. "US" counts only in capitals."""
    padded = phrase(text)
    return any(name in padded for name in country_names()) or any(
        word in text.replace(".", "").replace("/", " ").replace(",", " ").replace("?", " ").split()
        for word in ("US", "UK", "EU"))


def regions(text):
    """[(country, code, name)] of the states and provinces with this name or code."""
    import pycountry
    found = []
    for region in pycountry.subdivisions:
        country, _, code = region.code.partition("-")
        if text.strip() == code and code.isalpha() or phrase(region.name) == phrase(text):
            found.append((country, code, region.name))
    return found


def place_parts(location):
    """{city, region, country} of a location as written, as far as that is certain."""
    parts = [p.strip() for p in (location or "").split(",") if p.strip()]
    last = parts[-1] if parts else ""
    names_country = (len(last) > 2 or last in ("US", "UK")) and phrase(last) in country_codes()
    match parts:
        case [city, country] if names_country:
            return {"city": city, "country": country}
        case [city, region, country] if names_country:
            return {"city": city, "region": region, "country": country}
        case [city, region] if regions(region):  # "CA" can be California or Canada, so only the region is noted
            return {"city": city, "region": region}
    return {}
