#!/usr/bin/env python3
"""Convert any resume into structured JSON with the AI model set in applyporter.config.

Usage:
    python -m backend.profile.resume_reader resume.pdf              # writes resume.json next to it
    python -m backend.profile.resume_reader cv.docx out.json
    python -m backend.profile.resume_reader scan.png

Input:    PDF (including scans), Word, ODT, RTF, PowerPoint, images, HTML, LaTeX, Markdown, text, CSV, Excel
Requires: pip install -r requirements.txt, and an OpenAI key in .env or Ollama running
          sudo apt install poppler-utils tesseract-ocr libreoffice pandoc
          (poppler for PDFs, tesseract for scans, the others for Word and HTML/LaTeX)
"""
import argparse
import csv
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
from backend.language.english import check_english
from backend.language.text import phrase, strings, words
from backend.settings import AppError, model_name

OFFICE = {".doc", ".docx", ".odt", ".rtf", ".ppt", ".pptx", ".odp"}
SHEETS = {".xls", ".xlsx", ".ods"}
TABLES = {".csv", ".tsv"}
CELLS = " | "  # between the cells of a row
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
    """The pages of a PDF. Those without text are scans, so they are read as pictures."""
    pages = run("pdftotext", "-layout", path, "-").split("\f")[:-1]
    with tempfile.TemporaryDirectory() as tmp:
        for i, page in enumerate(pages):
            if sum(c.isalnum() for c in page) < 50:  # no real text layer: a scanned page
                image = Path(tmp) / f"page{i}"
                run("pdftoppm", "-r", "300", "-f", i + 1, "-l", i + 1,
                    "-singlefile", "-png", path, image)
                pages[i] = ocr(image.with_suffix(".png"))
    return pages


def read_office(path):
    """The pages of a Word, ODT, RTF or PowerPoint file."""
    # Going through PDF keeps text boxes and headers, which plain converters drop.
    with tempfile.TemporaryDirectory() as tmp:
        run("libreoffice", f"-env:UserInstallation=file://{tmp}/profile", "--headless",
            "--convert-to", "pdf", "--outdir", tmp, path)
        pdf = Path(tmp) / f"{path.stem}.pdf"
        if not pdf.is_file():
            raise AppError("This file could not be read. Try saving it as PDF.", f"LibreOffice could not open {path}")
        return read_pdf(pdf)


def read_table(path):
    """The rows of a CSV file, each cell with the name of its column, so that a row makes sense alone."""
    text = path.read_text(encoding="utf-8-sig", errors="replace")
    try:
        kind = csv.Sniffer().sniff(text[:5000], ",;\t|")
    except csv.Error:
        kind = csv.excel_tab if path.suffix.lower() == ".tsv" else csv.excel
    rows = csv.DictReader(text.splitlines(), dialect=kind)
    return "\n".join(CELLS.join(f"{name}: {cell.strip()}" for name, cell in row.items()
                               if name and isinstance(cell, str) and cell.strip()) for row in rows)


def read_sheets(path):
    """The rows of every sheet of an Excel file, one text for each sheet."""
    every_sheet = "csv:Text - txt - csv (StarCalc):44,34,76,1,,0,false,true,false,false,false,-1"
    with tempfile.TemporaryDirectory() as tmp:
        run("libreoffice", f"-env:UserInstallation=file://{tmp}/profile", "--headless",
            "--convert-to", every_sheet, "--outdir", tmp, path)
        return [read_table(sheet) for sheet in sorted(Path(tmp).glob("*.csv"))]


def read_pages(path):
    """The text of a file in any of the supported formats, page by page if it has pages."""
    kind = path.suffix.lower()
    if kind == ".pdf":
        pages = read_pdf(path)
    elif kind in OFFICE:
        pages = read_office(path)
    elif kind in SHEETS:
        pages = read_sheets(path)
    elif kind in TABLES:
        pages = [read_table(path)]
    elif kind in IMAGES:
        pages = [ocr(path)]
    elif kind in MARKUP:
        pages = [run("pandoc", "-f", MARKUP[kind], "-t", "plain", "--wrap=none", path)]
    elif kind in PLAIN:
        pages = [path.read_text(encoding="utf-8", errors="replace")]
    else:
        raise AppError(f"Files of the type “{kind}” cannot be read. Save it as PDF first.")
    pages = [unicodedata.normalize("NFKC", page) for page in pages]  # e.g. the "fi" ligature
    if not any(page.strip() for page in pages):
        raise AppError("No text was found in this file.", f"no text found in {path}")
    return pages


def read_text(path):
    """The whole text of a file."""
    return "\n".join(read_pages(path)).strip()


# ---------- Asking the model ----------


def ask_model(text):
    """Let the model sort the text of a resume into the fields of Resume."""
    check_english(text, "resume")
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
