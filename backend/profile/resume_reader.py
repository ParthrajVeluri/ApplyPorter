#!/usr/bin/env python3
"""Convert any resume into structured JSON with the AI model set in applyporter.config.

Usage:
    python -m backend.profile.resume_reader resume.pdf              # writes resume.json next to it
    python -m backend.profile.resume_reader cv.docx out.json
    python -m backend.profile.resume_reader scan.png

Input:    PDF (including scans), Word, ODT, RTF, images, HTML, LaTeX, Markdown, text
Requires: pip install -r requirements.txt, and an OpenAI key in .env or Ollama running
          sudo apt install poppler-utils tesseract-ocr libreoffice pandoc
          (poppler for PDFs, tesseract for scans, the others for Word and HTML/LaTeX)
"""
import argparse
import json
import subprocess
import sys
import tempfile
import unicodedata
from collections import Counter
from pathlib import Path

from backend.ai import model
from backend.ai.prompts import RESUME_PROMPT
from backend.ai.replies import Resume
from backend.language.text import phrase, strings, words
from backend.settings import AppError, model_name

OFFICE = {".doc", ".docx", ".odt", ".rtf"}
IMAGES = {".png", ".jpg", ".jpeg", ".tif", ".tiff", ".bmp", ".webp"}
MARKUP = {".html": "html", ".htm": "html", ".tex": "latex"}
PLAIN = {".txt", ".md", ".markdown", ""}


# ---------- Reading files ----------


def run(*cmd):
    """Run a command-line tool and return what it prints."""
    try:
        return subprocess.run([str(c) for c in cmd], check=True, capture_output=True,
                              encoding="utf-8", errors="replace").stdout
    except FileNotFoundError:
        raise AppError("This kind of file cannot be read right now. Try another format.",
                       f"'{cmd[0]}' is not installed (see README.md)")
    except subprocess.CalledProcessError as err:
        raise AppError("This file could not be read. Try another format.",
                       f"{cmd[0]} failed: {err.stderr.strip() or err.returncode}")


def ocr(image):
    """The text in a picture."""
    return run("tesseract", image, "stdout")


def read_pdf(path):
    """The text of a PDF. Pages without text are scans, so they are read as pictures."""
    pages = run("pdftotext", "-layout", path, "-").split("\f")[:-1]
    with tempfile.TemporaryDirectory() as tmp:
        for i, page in enumerate(pages):
            if sum(c.isalnum() for c in page) < 50:  # no real text layer: a scanned page
                image = Path(tmp) / f"page{i}"
                run("pdftoppm", "-r", "300", "-f", i + 1, "-l", i + 1,
                    "-singlefile", "-png", path, image)
                pages[i] = ocr(image.with_suffix(".png"))
    return "\n".join(pages)


def read_office(path):
    """The text of a Word, ODT or RTF file."""
    # Going through PDF keeps text boxes and headers, which plain converters drop.
    with tempfile.TemporaryDirectory() as tmp:
        run("libreoffice", f"-env:UserInstallation=file://{tmp}/profile", "--headless",
            "--convert-to", "pdf", "--outdir", tmp, path)
        pdf = Path(tmp) / f"{path.stem}.pdf"
        if not pdf.is_file():
            raise AppError("This file could not be read. Try saving it as PDF.", f"LibreOffice could not open {path}")
        return read_pdf(pdf)


def read_text(path):
    """The text of a resume in any of the supported formats."""
    kind = path.suffix.lower()
    if kind == ".pdf":
        text = read_pdf(path)
    elif kind in OFFICE:
        text = read_office(path)
    elif kind in IMAGES:
        text = ocr(path)
    elif kind in MARKUP:
        text = run("pandoc", "-f", MARKUP[kind], "-t", "plain", "--wrap=none", path)
    elif kind in PLAIN:
        text = path.read_text(encoding="utf-8", errors="replace")
    else:
        raise AppError(f"unsupported file type '{kind}'; save it as PDF first")

    text = unicodedata.normalize("NFKC", text).strip()  # e.g. the "fi" ligature
    if not text:
        raise AppError("No text was found in this file.", f"no text found in {path}")
    return text


# ---------- Asking the model ----------


def ask_model(text):
    """Let the model sort the text of a resume into the fields of Resume."""
    # The JSON is at most about 1.5x as long as the resume, at up to 1 token per 2.5 bytes.
    output = int(int(len(text.encode()) / 2.5) * 1.5) + 1000
    return model.chat(RESUME_PROMPT, text, Resume, output).model_dump()


# ---------- Checking the answer against the resume ----------


def check(resume, text):
    """Return (values that are not in the resume, resume lines missing from the JSON)."""
    source = phrase(text)
    values = list(strings(resume))
    invented = [f"{path}: {value}" for path, value in values if phrase(value) not in source]
    # A location used more often than the resume mentions it was copied to a wrong entry.
    places = [(path, value) for path, value in values if path.endswith("location")]
    used = Counter(phrase(value) for _, value in places)
    invented += [f"{path}: {value} (used more often than in the resume)"
                 for path, value in places
                 if 0 < source.count(phrase(value)) < used[phrase(value)]]
    found = {word for _, value in values for word in words(value)}
    missing = [line.strip() for line in text.splitlines()
               if len(set(words(line)) - found) > len(set(words(line))) / 2]
    return invented, missing


# ---------- Command line ----------


def main():
    """The command line: read a resume, save it as JSON and list what to check."""
    parser = argparse.ArgumentParser(description="Convert any resume into structured JSON.")
    parser.add_argument("resume", type=Path)
    parser.add_argument("output", type=Path, nargs="?",
                        help="default: the resume's name in lower case, with .json")
    args = parser.parse_args()
    output = args.output or args.resume.with_name(args.resume.stem.lower() + ".json")
    try:
        if not args.resume.is_file():
            raise AppError(f"{args.resume} not found")
        text = read_text(args.resume)
        print(f"Read {len(text)} characters; asking {model_name()}...",
              file=sys.stderr)
        resume = ask_model(text)
    except AppError as err:
        sys.exit(f"error: {err}")
    output.write_text(json.dumps(resume, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Saved {output}")

    invented, missing = check(resume, text)
    for title, items in (("Not found word for word in the resume", invented),
                         ("Possibly missing from the JSON", missing)):
        if items:
            print(f"\n{title}, please check:", *items, sep="\n  - ", file=sys.stderr)


if __name__ == "__main__":
    main()
