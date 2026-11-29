// Riftgate — choose a picture for an app's cover in Applications (a screenshot
// of the app works best). It's shrunk here, to 1280×720 at most and under
// 450 KB, before it goes to Riftgate's server.

const MAX_W = 1280, MAX_H = 720, MAX_CHARS = 440000;

// -> a data:image/jpeg URL, or null when nothing was chosen
export function pickCover() {
    return new Promise((resolve) => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = "image/png,image/jpeg,image/webp";
        input.addEventListener("change", () => {
            const file = input.files && input.files[0];
            if (!file) return resolve(null);
            shrink(file).then(resolve, () => resolve(null));
        });
        input.click();
    });
}

// read as a data: address (Riftgate's window only shows pictures from data:, https: and its own
// files; a blob: address would be refused), then drawn smaller and saved as a JPEG
export function shrink(file) {
    return new Promise((resolve, reject) => {
        if (!file || !/^image\/(png|jpeg|webp)$/i.test(file.type || "") && !/\.(png|jpe?g|webp)$/i.test(file.name || "")) return reject(new Error("not a picture"));
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("couldn't read it"));
        reader.onload = () => {
            const img = new Image();
            img.onload = () => {
                const k = Math.min(1, MAX_W / img.naturalWidth, MAX_H / img.naturalHeight);
                const c = document.createElement("canvas");
                c.width = Math.max(1, Math.round(img.naturalWidth * k));
                c.height = Math.max(1, Math.round(img.naturalHeight * k));
                const g = c.getContext("2d");
                g.fillStyle = "#000"; g.fillRect(0, 0, c.width, c.height);
                g.imageSmoothingQuality = "high";
                g.drawImage(img, 0, 0, c.width, c.height);
                let q = 0.86, out = c.toDataURL("image/jpeg", q);
                while (out.length > MAX_CHARS && q > 0.4) { q -= 0.08; out = c.toDataURL("image/jpeg", q); }
                out.length > MAX_CHARS ? reject(new Error("too large")) : resolve(out);
            };
            img.onerror = () => reject(new Error("not a picture"));
            img.src = String(reader.result || "");
        };
        reader.readAsDataURL(file);
    });
}
