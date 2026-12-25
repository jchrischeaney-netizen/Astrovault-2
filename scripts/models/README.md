# Close-up model images

Builds `src/assets/models/*.webp` and `src/data/skymap/models.json` from public observatory images
(sources, credits and links in `sources.json`). Needs Python 3 with numpy, opencv-python and Pillow.

    python3 fetch.py                                  # download the images
    python3 gas.py -                                  # nebulae: north up, stars and sky removed
    for i in 0 1 2; do python3 gal.py $i; done        # galaxies: deprojected to face-on light + dust maps
    python3 export.py                                 # write the app's files

`align.json` holds each image's measured position against the Digitized Sky Survey (made by `align.py`;
published positions were often off). NGC 6888 is published mirror-reversed and is corrected in `gas.py`.

What is real and what is not: brightness, colour and position come from the images. IC 443, IC 1805,
NGC 2024 and NGC 7000 use red survey plates tinted hydrogen red. M31, M106 and NGC 7331 are steeply tilted, so detail
is averaged along their rings. M104, NGC 891, NGC 3628 and NGC 5907 are seen edge-on: their face-on
pattern in `gal.py` is illustrative. Depth recipes and references are in `src/components/skymap/fly/models.js`.
