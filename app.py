"""
PakNoteGuard.AI - Flask inference service.

Wraps a fine-tuned MobileNetV2 model that recognises Pakistani currency
notes (denomination + front/back side) and exposes it over HTTP so the
Node/Express backend (or the React frontend) can call it.

Endpoints:
    GET  /         -> single-page web UI (static/index.html)
    GET  /health   -> {"status": "ok", "model_loaded": true}
    POST /predict  -> multipart form upload, field name "image"

Model details, source and caveats: see MODEL_NOTES.md.
"""

import io
import os
import threading

import numpy as np
from flask import Flask, jsonify, request, send_from_directory
from flask_cors import CORS
from PIL import Image, ImageOps, UnidentifiedImageError

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE_DIR, "static")
MODEL_PATH = os.environ.get(
    "MODEL_PATH", os.path.join(BASE_DIR, "model", "pkr_final_model.h5")
)
PORT = int(os.environ.get("PORT", "5000"))
MAX_UPLOAD_MB = 10

# Class labels in the exact order the model outputs them
# (alphabetical, as defined by the model's training pipeline - do not reorder).
CLASS_NAMES = [
    "10_back", "10_front",
    "100_back", "100_front",
    "1000_back", "1000_front",
    "20_back", "20_front",
    "50_back", "50_front",
    "500_back", "500_front",
    "5000_back", "5000_front",
]

IMG_SIZE = (224, 224)

# ---------------------------------------------------------------------------
# App + model loading (model is loaded once, at startup)
# ---------------------------------------------------------------------------

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = MAX_UPLOAD_MB * 1024 * 1024
CORS(app)

_model = None
_model_lock = threading.Lock()


def load_model():
    """Load the Keras model once. Returns True on success."""
    global _model
    try:
        import tensorflow as tf

        _model = tf.keras.models.load_model(MODEL_PATH)
        app.logger.info("Model loaded from %s", MODEL_PATH)
        return True
    except Exception as exc:  # file missing, TF missing, corrupt file, ...
        _model = None
        app.logger.error("Could not load model (%s): %s", MODEL_PATH, exc)
        return False


# ---------------------------------------------------------------------------
# Preprocessing - must match the model's training pipeline exactly:
# RGB -> ImageOps.fit to 224x224 (LANCZOS) -> scale /255.0 -> batch dim
# ---------------------------------------------------------------------------

def preprocess(image: Image.Image) -> np.ndarray:
    image = image.convert("RGB")
    image = ImageOps.fit(image, IMG_SIZE, Image.Resampling.LANCZOS)
    arr = np.asarray(image, dtype=np.float32) / 255.0
    return arr[np.newaxis, ...]


def parse_label(label: str):
    """'1000_front' -> (1000, 'front')"""
    denom_str, side = label.rsplit("_", 1)
    return int(denom_str), side


def prediction_entry(index: int, prob: float) -> dict:
    label = CLASS_NAMES[index]
    denomination, side = parse_label(label)
    return {
        "label": label,
        "denomination": denomination,
        "side": side,
        "confidence": round(float(prob), 4),
    }


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@app.get("/")
def index():
    """Serve the single-page web UI."""
    return send_from_directory(STATIC_DIR, "index.html")


@app.get("/health")
def health():
    return jsonify({"status": "ok", "model_loaded": _model is not None})


@app.post("/predict")
def predict():
    if _model is None:
        return jsonify({"error": "Model is not loaded on the server."}), 503

    if "image" not in request.files:
        return (
            jsonify({"error": "No image provided. Send a multipart form field named 'image'."}),
            400,
        )

    file = request.files["image"]
    if file.filename == "":
        return jsonify({"error": "Empty file uploaded."}), 400

    try:
        image = Image.open(io.BytesIO(file.read()))
        image.load()
    except (UnidentifiedImageError, OSError):
        return jsonify({"error": "Uploaded file is not a valid image."}), 400

    batch = preprocess(image)

    with _model_lock:
        probs = _model.predict(batch, verbose=0)[0]

    order = np.argsort(probs)[::-1]
    top = prediction_entry(int(order[0]), float(probs[order[0]]))
    top3 = [prediction_entry(int(i), float(probs[i])) for i in order[:3]]

    return jsonify(
        {
            "denomination": top["denomination"],
            "side": top["side"],
            "label": top["label"],
            "confidence": top["confidence"],
            "top3": top3,
        }
    )


@app.errorhandler(413)
def too_large(_err):
    return jsonify({"error": f"Image too large. Max size is {MAX_UPLOAD_MB} MB."}), 413


# Load at import time so gunicorn workers have the model ready.
load_model()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=PORT)
