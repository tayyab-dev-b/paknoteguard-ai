# Model Notes — PakNoteGuard.AI inference service

## Model source

- Repository: https://github.com/AliHassan-hum/Pakistani-Currency-Recognition
- File: `pkr_final_model.h5` (expected at `model/pkr_final_model.h5` in this project)
- Architecture: **MobileNetV2**, fine-tuned via transfer learning (TensorFlow / Keras)

## What the model does

Classifies a Pakistani banknote photo into one of **14 classes** —
7 denominations × 2 sides (front / back):

`10, 20, 50, 100, 500, 1000, 5000` × `front, back`

Class output order (alphabetical, must not be changed):

```
10_back, 10_front, 100_back, 100_front, 1000_back, 1000_front,
20_back, 20_front, 50_back, 50_front, 500_back, 500_front,
5000_back, 5000_front
```

## Input spec (verified against the source repo's app.py)

- Format: any common image (jpg/png), converted to **RGB**
- Resize: `ImageOps.fit` to **224 × 224** (LANCZOS resampling)
- Scale: pixel values **/ 255.0**
- Shape fed to the model: `(1, 224, 224, 3)`

## Reported performance

- **Validation accuracy: 88.42%** — as stated in the source repository's README.
  This is the model author's own reported figure; it has not been independently
  re-measured here.

## Important limitations

- **Denomination + side only.** This model does **NOT** detect counterfeit
  notes — there is no real-vs-fake output. PakNoteGuard's counterfeit-detection
  goal would need a separate model/dataset; this service covers note
  recognition only.
- **No Rs 75 class** (commemorative note is not in the training classes).
- **No license file** in the source repository. Treat as portfolio / demo use
  only — flag and resolve licensing before any commercial use.

## Verified locally — 2026-11-26

The model file was copied into this project and the full service was run and
tested end-to-end on this machine (user approved handling the third-party
model file in chat on 2026-11-26).

- **Model file:** `model/pkr_final_model.h5` — **24,883,936 bytes**; MD5 of the
  copied file matches the source clone exactly
  (`d0fd379685e14068cff2475774eb4328`).
- **Environment:** Python 3.12 venv (`.venv`) with tensorflow 2.21.0,
  keras 3.15.1, flask 3.1.3, flask-cors 6.0.5, pillow 13.0.0, numpy 2.5.5,
  gunicorn 27.0.1.
- **Load check:** `tf.keras.models.load_model(...)` succeeds. Model is a
  `Sequential` with base layer `mobilenetv2_1.00_224`.
  - Input shape: `(None, 224, 224, 3)`
  - Output shape: `(None, 14)` — matches the 14 classes above.
- **Endpoint tests** (Flask dev server on a test port, then shut down):
  - `GET /health` → `{"model_loaded": true, "status": "ok"}`
  - `POST /predict` with a dummy solid-colour 800×400 JPEG → HTTP 200 with a
    valid response: top label `5000_front`, confidence `0.872`, plus a top-3
    list. (The dummy image is not a real banknote, so the label itself is
    meaningless — the test proves the upload → preprocess → inference → JSON
    pipeline runs end-to-end.)
  - `POST /predict` with no `image` field → HTTP **400** with
    `{"error": "No image provided. Send a multipart form field named 'image'."}`

Still **not** verified: accuracy on real banknote photos (the 88.42% figure
above remains the author's reported number), and behaviour under gunicorn /
on Render — the service was tested with the Flask dev server only.
