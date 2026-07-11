#!/usr/bin/env python3
"""Convenience entry point so the scraper can be run without `-m`:

    python scrape_trickyssc.py --exam ssc-cgl --year 2023

Equivalent to `python -m scraper …`.
"""

from scraper.cli import main

if __name__ == "__main__":
    raise SystemExit(main())
