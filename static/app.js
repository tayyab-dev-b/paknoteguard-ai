/* PakNoteGuard.AI — web UI logic (vanilla JS, no dependencies) */
(function () {
  "use strict";

  var MAX_BYTES = 10 * 1024 * 1024; // matches server MAX_UPLOAD_MB
  var LOW_CONF = 0.6;               // below this, show the "clearer photo" hint
  var MAX_RECENT = 6;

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

    var form = new FormData();
    form.append("image", selectedFile);

    fetch("/predict", { method: "POST", body: form })
      .then(function (resp) {
        return resp.json()
          .then(function (data) { return { ok: resp.ok, data: data }; })
          .catch(function () { return { ok: false, data: null }; });
      })
      .then(function (result) {
        if (!result.ok || !result.data) {
          var msg = (result.data && result.data.error)
            ? result.data.error
            : "The server couldn't scan that photo. Please try again.";
          showError(msg);
          return;
        }
        renderResult(result.data);
        addRecent(result.data);
      })
      .catch(function () {
        showError("Couldn't reach the scanning service. Check your connection and try again.");
      })
      .finally(function () {
        setScanning(false);
      });
  });
})();
