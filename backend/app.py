from flask import Flask, jsonify
from flask_cors import CORS
from contextlib import closing
from flask import request
import math
from psycopg2.extras import Json
from backend.db import get_connection


app = Flask(__name__)

CORS(app)


@app.route("/api/health", methods=["GET"])
def health():

    try:

        with closing(get_connection()) as conn:

            with conn.cursor() as cur:

                cur.execute("""
                    SELECT
                        current_database() AS database,
                        current_user AS database_user,
                        COUNT(*) AS total_candidates
                    FROM sdss_api.v_candidate_geometries;
                """)

                result = dict(cur.fetchone())

        return jsonify({
            "status": "ok",
            "database_connected": True,
            **result
        })

    except Exception:

        app.logger.exception("Database connection failed")

        return jsonify({
            "status": "error",
            "database_connected": False
        }), 500

def fetch_records(query, params=None):
    """Execute a read-only query and return records."""

    with closing(get_connection()) as conn:

        with conn.cursor() as cur:

            cur.execute(query, params)

            return [dict(row) for row in cur.fetchall()]


@app.route("/api/interventions", methods=["GET"])
def interventions():

    records = fetch_records("""
        SELECT *
        FROM sdss_api.v_intervention_metadata
        ORDER BY intervention_id;
    """)

    return jsonify(records)


@app.route("/api/stakeholders", methods=["GET"])
def stakeholders():

    records = fetch_records("""
        SELECT *
        FROM sdss_api.v_stakeholder_metadata
        ORDER BY stakeholder_id;
    """)

    return jsonify(records)


@app.route("/api/criteria", methods=["GET"])
def criteria():

    records = fetch_records("""
        SELECT *
        FROM sdss_api.v_criterion_metadata
        ORDER BY intervention_id, display_order;
    """)

    return jsonify(records)


@app.route("/api/weights", methods=["GET"])
def weights():

    records = fetch_records("""
        SELECT *
        FROM sdss_api.v_stakeholder_weight_metadata
        ORDER BY intervention_id, stakeholder_id;
    """)

    return jsonify(records)

@app.route("/api/candidates", methods=["GET"])
def candidates():

    intervention_id = request.args.get(
        "intervention", ""
    ).strip().upper()

    if intervention_id not in ("A", "B", "C", "D", "E"):

        return jsonify({
            "error": "Intervention must be A, B, C, D or E."
        }), 400

    records = fetch_records("""
        SELECT

            candidate_id,
            intervention_id,
            intervention_name,
            source_id,
            source_type,
            candidate_name,
            candidate_status,

            ST_AsGeoJSON(geom)::json AS geometry

        FROM sdss_api.v_candidate_geometries

        WHERE intervention_id = %s

        ORDER BY candidate_id;

    """, (intervention_id,))

    features = []

    for record in records:

        geometry = record.pop("geometry")

        features.append({
            "type": "Feature",
            "id": record["candidate_id"],
            "geometry": geometry,
            "properties": record
        })

    return jsonify({
        "type": "FeatureCollection",
        "features": features
    })

@app.route("/api/score", methods=["POST"])
def score():

    data = request.get_json(silent=True)

    if not isinstance(data, dict):
        return jsonify({"error": "Invalid JSON request."}), 400

    intervention_id = str(
        data.get("intervention", "")
    ).strip().upper()

    method = data.get("method", "wlc")

    weights = data.get("weights", {})

    # Validate intervention
    if intervention_id not in ("A", "B", "C", "D", "E"):
        return jsonify({
            "error": "Invalid intervention."
        }), 400

    # Validate scoring method
    if method not in ("wlc", "fuzzy_and"):
        return jsonify({
            "error": "Invalid scoring method."
        }), 400

    # Validate weights
    if not isinstance(weights, dict) or not weights:
        return jsonify({
            "error": "Criterion weights are required."
        }), 400

    for value in weights.values():

        if (
            isinstance(value, bool)
            or not isinstance(value, (int, float))
            or not 0 <= value <= 100
            or not math.isfinite(value)
        ):
            return jsonify({
                "error": "Weights must be numbers between 0 and 100."
            }), 400

    if sum(weights.values()) <= 0:
        return jsonify({
            "error": "At least one weight must be positive."
        }), 400

    # Validate criterion codes
    criteria = fetch_records("""
        SELECT criterion_code
        FROM sdss_api.v_criterion_metadata
        WHERE intervention_id = %s;
    """, (intervention_id,))

    valid_codes = {
        row["criterion_code"] for row in criteria
    }

    if not set(weights).issubset(valid_codes):
        return jsonify({
            "error": "Invalid criterion code."
        }), 400

    # Execute unified PostgreSQL scoring function
    records = fetch_records("""
        SELECT

            candidate_id,
            intervention_id,
            source_id,
            source_type,
            candidate_name,
            suitability_score,
            suitability_rank,

            ST_AsGeoJSON(geom)::json AS geometry

        FROM sdss_api.fn_score_intervention(
            %s,
            %s::jsonb,
            %s
        )

        ORDER BY suitability_rank, candidate_id;

    """, (
        intervention_id,
        Json(weights),
        method
    ))

    features = []

    for record in records:

        geometry = record.pop("geometry")

        features.append({
            "type": "Feature",
            "id": record["candidate_id"],
            "geometry": geometry,
            "properties": record
        })

    return jsonify({
        "type": "FeatureCollection",
        "intervention": intervention_id,
        "method": method,
        "candidate_count": len(features),
        "features": features
    })
@app.route("/api/candidate-criteria", methods=["GET"])
def candidate_criteria():

    intervention_id = request.args.get(
        "intervention", ""
    ).strip().upper()

    if intervention_id not in ("A", "B", "C", "D", "E"):

        return jsonify({
            "error": "Invalid intervention."
        }), 400

    records = fetch_records("""
        SELECT

            candidate_id,
            intervention_id,
            source_id,
            source_type,
            criterion_id,
            criterion_code,
            raw_value::double precision AS raw_value,
            normalized_score::double precision
                AS normalized_score

        FROM sdss_api.v_candidate_criteria

        WHERE intervention_id = %s

        ORDER BY candidate_id, criterion_id;

    """, (intervention_id,))

    return jsonify(records)
def records_to_geojson(records):

    features = []

    for record in records:

        geometry = record.pop("geometry")

        features.append({
            "type": "Feature",
            "id": record["street_id"],
            "geometry": geometry,
            "properties": record
        })

    return {
        "type": "FeatureCollection",
        "features": features
    }


@app.route("/api/consensus", methods=["GET"])
def consensus():

    records = fetch_records("""
        SELECT
            street_id,
            full_street_name,
            supporting_stakeholders,
            all_three_support,
            total_top_10_placements,
            stakeholder_consensus_pct,
            top_10_placement_pct,
            supporting_groups,
            consensus_class,

            ST_AsGeoJSON(
                ST_Transform(geom, 4326)
            )::json AS geometry

        FROM sdss_api.v_street_intervention_consensus

        ORDER BY supporting_stakeholders DESC,
                 total_top_10_placements DESC,
                 street_id;
    """)

    return jsonify(records_to_geojson(records))


@app.route("/api/clusters", methods=["GET"])
def clusters():

    records = fetch_records("""
        SELECT
            street_id,
            full_street_name,
            supporting_stakeholders,
            consensus_class,
            total_top_10_placements,
            supported_infiltration_sites,
            supported_open_space_sites,
            cluster_type,

            ST_AsGeoJSON(
                ST_Transform(geom, 4326)
            )::json AS geometry

        FROM sdss_api.v_integrated_intervention_clusters

        ORDER BY supporting_stakeholders DESC,
                 street_id;
    """)

    return jsonify(records_to_geojson(records))
@app.route("/api/context/<layer>", methods=["GET"])
def context_layer(layer):

    allowed_layers = {
        "boundary": "v_context_boundary",
        "flooding": "v_context_flooding",
        "gi": "v_context_gi",
        "catch_basins": "v_context_catch_basins",
        "streets": "v_context_streets",
        "parks": "v_context_parks"
    }

    if layer not in allowed_layers:

        return jsonify({
            "error": "Invalid contextual layer."
        }), 400

    view_name = allowed_layers[layer]

    records = fetch_records(f"""
        SELECT
            id,
            to_jsonb(v) - 'geom' AS properties,
            ST_AsGeoJSON(geom)::json AS geometry

        FROM sdss_api.{view_name} v

        ORDER BY id;
    """)

    features = []

    for record in records:

        features.append({
            "type": "Feature",
            "id": record["id"],
            "geometry": record["geometry"],
            "properties": record["properties"]
        })

    return jsonify({
        "type": "FeatureCollection",
        "layer": layer,
        "feature_count": len(features),
        "features": features
    })
if __name__ == "__main__":

    app.run(
        host="127.0.0.1",
        port=5001,
        debug=False
    )
