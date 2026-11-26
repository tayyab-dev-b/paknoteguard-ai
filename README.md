# Ai-based-Counterfiet-Currency-detection-Project-
AI-based counterfeit currency detection system using MERN stack and image processing (In progress)

## Flask Inference Service

`app.py` serves the Pakistani currency recognition model over HTTP
(denomination + front/back side — see `MODEL_NOTES.md` for the model
source, input spec, reported accuracy and limitations).

Run locally:

```bash
pip install -r requirements.txt
python app.py
```

Endpoints:

- `GET /` → the single-page web UI (see below)
- `GET /health` → `{"status": "ok", "model_loaded": true}`
- `POST /predict` — multipart upload, field name `image` → denomination,
  side, confidence and top-3 predictions as JSON.

Deploy-ready for Render free tier via `render.yaml` (gunicorn).

## Web UI

A polished single-page interface lives in `static/` (hand-written
HTML/CSS/JS — no build step, no external dependencies) and is served by
Flask at `GET /`. Just start the service and open
<http://localhost:5000/> in a browser.

What it does:

- Drag-and-drop (or tap/click) photo upload with instant preview, plus a
  camera-capture button on mobile.
- Animated "scanning" state while the note is sent to `POST /predict`.
- Result card with the denomination in large type, front/back side, an
  animated confidence meter (colour-coded: emerald / amber / red), a
  top-3 matches breakdown, and a "try a clearer photo" hint when the
  model is unsure.
- An in-page "Recent scans" strip (kept in browser memory only) and
  denomination chips for all supported notes (Rs 10 – Rs 5,000).

**Scope note:** the UI is a *recognition* module — it identifies the
denomination and side of a note. Authenticity (real/fake) verification
is a separate, upcoming module and is not claimed anywhere in the UI.
