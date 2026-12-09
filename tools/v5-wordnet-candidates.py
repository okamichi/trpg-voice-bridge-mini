"""List Japanese WordNet 1.1 candidates by sense for review.

Usage: python3 tools/v5-wordnet-candidates.py /path/to/wnjpn.db whisper sigh
Database: https://github.com/bond-lab/wnja/releases/tag/v1.1
"""
import argparse
import sqlite3
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("database", type=Path)
parser.add_argument("lemmas", nargs="+")
args = parser.parse_args()
query = """
SELECT DISTINCT s.synset, b.lemma
FROM word a JOIN sense s ON a.wordid = s.wordid
JOIN sense t ON s.synset = t.synset JOIN word b ON t.wordid = b.wordid
WHERE a.lang = 'eng' AND a.lemma = ? AND b.lang = 'jpn'
ORDER BY s.synset, b.lemma
"""
with sqlite3.connect(args.database.resolve().as_uri() + "?mode=ro", uri=True) as db:
    for lemma in args.lemmas:
        for sense, word in db.execute(query, (lemma,)):
            print(lemma, sense, word, sep="\t")
