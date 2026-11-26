"""
PakNoteGuard.AI - Streamlit edition.

Same model, same preprocessing as the Flask service (app.py):
a fine-tuned MobileNetV2 that recognises Pakistani currency notes
(denomination + front/back side). This file exists so the project can
also run on Streamlit Community Cloud straight from GitHub.

Recognition module only - authenticity (real/fake) verification is
the next module, and this UI says so honestly.
"""

import os

import numpy as np
import streamlit as st
from PIL import Image, ImageOps

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
MODEL_PATH = os.environ.get(
    "MODEL_PATH", os.path.join(BASE_DIR, "model", "pkr_final_model.h5")
)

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


@st.cache_resource(show_spinner="Loading the AI model...")
def load_model():
    import tensorflow as tf

    return tf.keras.models.load_model(MODEL_PATH)


def preprocess(image: Image.Image) -> np.ndarray:
    """RGB -> ImageOps.fit to 224x224 (LANCZOS) -> scale /255.0 -> batch dim."""
    image = image.convert("RGB")
    image = ImageOps.fit(image, IMG_SIZE, Image.Resampling.LANCZOS)
    arr = np.asarray(image, dtype=np.float32) / 255.0
    return arr[np.newaxis, ...]


def parse_label(label: str):
    """'1000_front' -> (1000, 'front')"""
    denom_str, side = label.rsplit("_", 1)
    return int(denom_str), side


st.set_page_config(page_title="PakNoteGuard.AI", page_icon="🛡️", layout="centered")

st.title("🛡️ PakNoteGuard.AI")
st.subheader("Pakistani Currency Note Recognition")
st.write(
    "Upload or snap a banknote photo — the AI identifies the "
    "denomination and side in seconds."
)
st.caption("Rs 10 · Rs 20 · Rs 50 · Rs 100 · Rs 500 · Rs 1,000 · Rs 5,000 — Front / Back")

model = load_model()

uploaded = st.file_uploader(
    "Choose a banknote photo (JPG / PNG)", type=["jpg", "jpeg", "png"]
)
camera = st.camera_input("...or take a photo")

source = uploaded if uploaded is not None else camera

if source is not None:
    image = Image.open(source)
    st.image(image, caption="Your banknote", use_container_width=True)

    with st.spinner("Scanning..."):
        probs = model.predict(preprocess(image), verbose=0)[0]

    order = np.argsort(probs)[::-1]
    top_label = CLASS_NAMES[int(order[0])]
    denomination, side = parse_label(top_label)
    confidence = float(probs[order[0]])

    st.success("Scan complete")
    st.markdown(f"## Rs {denomination:,}")
    st.markdown(f"**Side:** {side.capitalize()} · **Confidence:** {confidence:.1%}")
    st.progress(confidence)

    if confidence < 0.60:
        st.info("Tip: a clearer, flatter photo of the note usually scores higher.")

    st.markdown("### Top 3 matches")
    for idx in order[:3]:
        label = CLASS_NAMES[int(idx)]
        denom, sd = parse_label(label)
        prob = float(probs[idx])
        st.write(f"Rs {denom:,} — {sd.capitalize()} · {prob:.1%}")
        st.progress(prob)

st.divider()
st.caption(
    "Powered by a fine-tuned MobileNetV2 model · 14 classes "
    "(7 denominations × front/back). Recognition module — authenticity "
    "(real/fake) verification is the next module."
)
st.caption("Built by Muhammad Tayyab — MERN Stack Developer · Python · AI")
