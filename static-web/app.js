/* PakNoteGuard.AI — web UI logic (vanilla JS + TensorFlow.js)
   Static edition: the model runs fully in the browser via TFJS.
   No photo ever leaves the device. */
(function () {
  "use strict";

  var MAX_BYTES = 10 * 1024 * 1024; // matches server MAX_UPLOAD_MB
  var LOW_CONF = 0.6;               // below this, show the "clearer photo" hint
  var MAX_RECENT = 6;

  // Class labels in the exact order the model outputs them
  // (alphabetical — identical to CLASS_NAMES in app.py; do not reorder).
  var CLASS_NAMES = [
    "10_back", "10_front",
    "100_back", "100_front",
    "1000_back", "1000_front",
    "20_back", "20_front",
    "50_back", "50_front",
    "500_back", "500_front",
    "5000_back", "5000_front"
  ];
  var MODEL_URL = "./web-model/model.json";
  var IMG = 224;

  // ----- Elements -----
  var dropzone     = document.getElementById("dropzone");
  var dzEmpty      = document.getElementById("dzEmpty");
  var preview      = document.getElementById("preview");
  var scanline     = document.getElementById("scanline");
  var scanningBadge = document.getElementById("scanningBadge");
  var fileInput    = document.getElementById("fileInput");
  var cameraInput  = document.getElementById("cameraInput");
  var btnBrowse    = document.getElementById("btnBrowse");
  var btnCamera    = document.getElementById("btnCamera");
  var btnScan      = document.getElementById("btnScan");
  var errorBox     = document.getElementById("errorBox");

  var resultCard   = document.getElementById("resultCard");
  var resDenom     = document.getElementById("resDenom");
  var resSide      = document.getElementById("resSide");
  var resConfPct   = document.getElementById("resConfPct");
  var resMeter     = document.getElementById("resMeter");
  var lowConfHint  = document.getElementById("lowConfHint");
  var top3List     = document.getElementById("top3List");

  var recentCard   = document.getElementById("recentCard");
  var recentList   = document.getElementById("recentList");

  // ----- State -----
  var selectedFile = null;
  var previewDataUrl = null;
  var scanning = false;
  var recentScans = []; // JS memory only: {img, denom, side, conf}

  // ----- Helpers -----
  function showError(msg) {
    errorBox.textContent = msg;
    errorBox.classList.remove("hidden");
  }
  function clearError() {
    errorBox.textContent = "";
    errorBox.classList.add("hidden");
  }
  function fmtRs(n) {
    return "Rs " + Number(n).toLocaleString("en-US");
  }
  function fmtPct(c) {
    return Math.round(c * 100) + "%";
  }
  function confClass(c) {
    if (c >= 0.75) return "high";
    if (c >= 0.45) return "mid";
    return "low";
  }

  // ----- File selection -----
  function handleFile(file) {
    if (!file) return;
    clearError();

    if (file.type && file.type.indexOf("image/") !== 0) {
      showError("That file isn't an image. Please choose a photo of the banknote (JPG or PNG).");
      return;
    }
    if (file.size > MAX_BYTES) {
      showError("That image is larger than 10 MB. Please pick a smaller photo.");
      return;
    }

    var reader = new FileReader();
    reader.onload = function () {
      selectedFile = file;
      previewDataUrl = reader.result;
      preview.src = previewDataUrl;
      preview.classList.remove("hidden");
      dzEmpty.classList.add("hidden");
      dropzone.classList.add("has-image");
      btnScan.disabled = scanning;
      resultCard.classList.add("hidden");
    };
    reader.onerror = function () {
      showError("Couldn't read that file. Please try another photo.");
    };
    reader.readAsDataURL(file);
  }

  btnBrowse.addEventListener("click", function () { fileInput.click(); });
  btnCamera.addEventListener("click", function () { cameraInput.click(); });
  fileInput.addEventListener("change", function () {
    handleFile(fileInput.files[0]);
    fileInput.value = "";
  });
  cameraInput.addEventListener("change", function () {
    handleFile(cameraInput.files[0]);
    cameraInput.value = "";
  });

  dropzone.addEventListener("click", function () {
    if (!selectedFile) fileInput.click();
  });
  dropzone.addEventListener("keydown", function (e) {
    if ((e.key === "Enter" || e.key === " ") && !selectedFile) {
      e.preventDefault();
      fileInput.click();
    }
  });

  ["dragenter", "dragover"].forEach(function (evt) {
    dropzone.addEventListener(evt, function (e) {
      e.preventDefault();
      dropzone.classList.add("dragover");
    });
  });
  ["dragleave", "drop"].forEach(function (evt) {
    dropzone.addEventListener(evt, function (e) {
      e.preventDefault();
      dropzone.classList.remove("dragover");
    });
  });
  dropzone.addEventListener("drop", function (e) {
    var files = e.dataTransfer && e.dataTransfer.files;
    if (files && files.length) handleFile(files[0]);
  });
  // Stop the browser from navigating away when a file is dropped outside the zone.
  ["dragover", "drop"].forEach(function (evt) {
    window.addEventListener(evt, function (e) { e.preventDefault(); });
  });

  // ----- In-browser inference (TensorFlow.js) -----

  // The model is loaded once and cached. A failed load clears the cache
  // so the next Scan tap can retry.
  var modelPromise = null;
  function loadModel() {
    if (!modelPromise) {
      if (typeof tf === "undefined") {
        return Promise.reject(new Error("tfjs-missing"));
      }
      modelPromise = tf.loadGraphModel(MODEL_URL).catch(function (err) {
        modelPromise = null;
        throw err;
      });
    }
    return modelPromise;
  }

  // Warm the model in the background once the page is idle, so the
  // first real scan feels instant. Failures are silent here — the
  // scan handler reports them properly.
  window.addEventListener("load", function () {
    var warm = function () { loadModel().catch(function () {}); };
    if ("requestIdleCallback" in window) requestIdleCallback(warm);
    else setTimeout(warm, 1500);
  });

  // Decode the selected file WITHOUT applying EXIF orientation, matching
  // the server pipeline (PIL opens the raw pixels; app.py does not call
  // ImageOps.exif_transpose). Falls back to the preview <img> element.
  function decodeImage(file) {
    if (window.createImageBitmap) {
      return createImageBitmap(file, { imageOrientation: "none" })
        .catch(function () { return createImageBitmap(file); })
        .catch(function () { return preview; });
    }
    return Promise.resolve(preview);
  }

  // Replicates app.py's preprocessing:
  //   RGB -> ImageOps.fit to 224x224 -> /255.0 -> batch dim
  // ImageOps.fit centre-crops to the target aspect ratio (square here)
  // and resizes. Browsers have no Lanczos canvas filter, so large
  // downscales are done in halving steps with high-quality smoothing,
  // which closely approximates the PIL result.
  function imageToTensor(source) {
    var sw = source.width || source.naturalWidth;
    var sh = source.height || source.naturalHeight;
    var side = Math.min(sw, sh);
    var sx = (sw - side) / 2;
    var sy = (sh - side) / 2;

    var cur = document.createElement("canvas");
    cur.width = side;
    cur.height = side;
    var cctx = cur.getContext("2d");
    cctx.imageSmoothingEnabled = true;
    cctx.imageSmoothingQuality = "high";
    cctx.drawImage(source, sx, sy, side, side, 0, 0, side, side);

    var size = side;
    while (size > IMG * 2) {
      var ns = Math.floor(size / 2);
      var next = document.createElement("canvas");
      next.width = ns;
      next.height = ns;
      var nctx = next.getContext("2d");
      nctx.imageSmoothingEnabled = true;
      nctx.imageSmoothingQuality = "high";
      nctx.drawImage(cur, 0, 0, ns, ns);
      cur = next;
      size = ns;
    }

    var canvas = document.createElement("canvas");
    canvas.width = IMG;
    canvas.height = IMG;
    var ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(cur, 0, 0, IMG, IMG);

    var rgba = ctx.getImageData(0, 0, IMG, IMG).data;
    var floats = new Float32Array(IMG * IMG * 3);
    for (var i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
      floats[j]     = rgba[i] / 255.0;
      floats[j + 1] = rgba[i + 1] / 255.0;
      floats[j + 2] = rgba[i + 2] / 255.0;
    }
    return tf.tensor4d(floats, [1, IMG, IMG, 3]);
  }

  function parseLabel(label) {
    var cut = label.lastIndexOf("_");
    return {
      denomination: parseInt(label.slice(0, cut), 10),
      side: label.slice(cut + 1)
    };
  }

  function round4(x) {
    return Math.round(x * 10000) / 10000;
  }

  // Build the exact same result object the /predict endpoint returns:
  // {denomination, side, label, confidence, top3:[{label, denomination,
  //  side, confidence}]}
  function toResult(probs) {
    var order = probs
      .map(function (p, i) { return { p: p, i: i }; })
      .sort(function (a, b) { return b.p - a.p; });

    function entry(o) {
      var label = CLASS_NAMES[o.i];
      var parsed = parseLabel(label);
      return {
        label: label,
        denomination: parsed.denomination,
        side: parsed.side,
        confidence: round4(o.p)
      };
    }

    var top = entry(order[0]);
    return {
      denomination: top.denomination,
      side: top.side,
      label: top.label,
      confidence: top.confidence,
      top3: order.slice(0, 3).map(entry)
    };
  }

  function runInference() {
    return loadModel().then(function (model) {
      return decodeImage(selectedFile).then(function (bmp) {
        var input = imageToTensor(bmp);
        var output = null;
        var probsPromise;
        try {
          output = model.predict(input);
          probsPromise = output.data();
        } catch (err) {
          input.dispose();
          if (bmp && bmp.close) bmp.close();
          throw err;
        }
        return probsPromise.then(function (probs) {
          input.dispose();
          if (output) output.dispose();
          if (bmp && bmp.close) bmp.close();
          return toResult(Array.prototype.slice.call(probs));
        });
      });
    });
  }

  // ----- Scanning -----
  function setScanning(on) {
    scanning = on;
    scanline.classList.toggle("hidden", !on);
    scanningBadge.classList.toggle("hidden", !on);
    btnScan.disabled = on || !selectedFile;
    btnBrowse.disabled = on;
    btnCamera.disabled = on;
    btnScan.textContent = on ? "Scanning…" : "🔍 Scan Note";
  }

  function renderResult(data) {
    var cls = confClass(data.confidence);

    resDenom.textContent = fmtRs(data.denomination);
    resSide.textContent = data.side === "front" ? "Front side" : "Back side";
    resConfPct.textContent = fmtPct(data.confidence);
    resConfPct.className = "meter-pct " + cls;

    resMeter.className = "meter-fill " + cls;
    resMeter.style.width = "0%";
    // Force reflow so the width transition animates.
    void resMeter.offsetWidth;
    resMeter.style.width = Math.round(data.confidence * 100) + "%";

    lowConfHint.classList.toggle("hidden", data.confidence >= LOW_CONF);

    top3List.innerHTML = "";
    (data.top3 || []).forEach(function (entry) {
      var li = document.createElement("li");

      var label = document.createElement("span");
      label.className = "t3-label";
      label.textContent = fmtRs(entry.denomination) + " · " + entry.side;

      var track = document.createElement("span");
      track.className = "t3-track";
      var bar = document.createElement("span");
      bar.className = "t3-bar";
      bar.style.display = "block";
      bar.style.width = Math.max(2, Math.round(entry.confidence * 100)) + "%";
      track.appendChild(bar);

      var pct = document.createElement("span");
      pct.className = "t3-pct";
      pct.textContent = fmtPct(entry.confidence);

      li.appendChild(label);
      li.appendChild(track);
      li.appendChild(pct);
      top3List.appendChild(li);
    });

    resultCard.classList.remove("hidden");
    resultCard.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function addRecent(data) {
    recentScans.unshift({
      img: previewDataUrl,
      denom: data.denomination,
      side: data.side,
      conf: data.confidence
    });
    if (recentScans.length > MAX_RECENT) recentScans.length = MAX_RECENT;

    recentList.innerHTML = "";
    recentScans.forEach(function (s) {
      var li = document.createElement("li");

      var img = document.createElement("img");
      img.src = s.img;
      img.alt = "";

      var mid = document.createElement("span");
      var label = document.createElement("span");
      label.className = "r-label";
      label.textContent = fmtRs(s.denom);
      var side = document.createElement("span");
      side.className = "r-side";
      side.textContent = " · " + s.side;
      mid.appendChild(label);
      mid.appendChild(side);

      var conf = document.createElement("span");
      conf.className = "r-conf " + confClass(s.conf);
      conf.style.color = s.conf >= 0.75 ? "var(--emerald-bright)" : (s.conf >= 0.45 ? "var(--amber)" : "var(--red)");
      conf.textContent = fmtPct(s.conf);

      li.appendChild(img);
      li.appendChild(mid);
      li.appendChild(conf);
      recentList.appendChild(li);
    });
    recentCard.classList.remove("hidden");
  }

  btnScan.addEventListener("click", function () {
    if (scanning) return; // no double-submits
    clearError();

    if (!selectedFile) {
      showError("Please choose a photo of the banknote first.");
      return;
    }

    setScanning(true);

    runInference()
      .then(function (data) {
        renderResult(data);
        addRecent(data);
      })
      .catch(function (err) {
        if (err && err.message === "tfjs-missing") {
          showError("The recognition engine couldn't load. Check your connection and reload the page.");
        } else if (!modelPromise) {
          showError("Couldn't load the recognition model. Check your connection and try again.");
        } else {
          showError("Couldn't scan that photo. Please try again with a clearer image.");
        }
      })
      .finally(function () {
        setScanning(false);
      });
  });
})();
