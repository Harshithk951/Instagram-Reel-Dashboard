const words = {{WORDS_JSON}};
words.forEach(w => {
  tl.to(`#${w.id}`, {color:"{{ACCENT}}", scale:1.05, duration:0.05}, w.startSec)
    .to(`#${w.id}`, {color:"{{TEXT}}",   scale:1.00, duration:0.05}, w.endSec);
});
