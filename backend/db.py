import os
from pathlib import Path

import psycopg2
from dotenv import load_dotenv
from psycopg2.extras import RealDictCursor


# Locate the project root
BASE_DIR = Path(__file__).resolve().parent.parent

# Load database credentials
load_dotenv(BASE_DIR / ".env")


def get_connection():
    """Create a connection to the SDSS database."""

    return psycopg2.connect(
        host=os.getenv("DB_HOST"),
        port=os.getenv("DB_PORT", "5432"),
        dbname=os.getenv("DB_NAME"),
        user=os.getenv("DB_USER"),
        password=os.getenv("DB_PASSWORD"),
        cursor_factory=RealDictCursor,
        connect_timeout=10,
        options="-c default_transaction_read_only=on"
    )
