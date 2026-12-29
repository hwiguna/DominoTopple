# Domino Topple

2,409 dominoes toppling in your browser, with real physics, a film crew's worth of camera cuts, and sound. Made with [three.js](https://threejs.org).

[![Rainbow domino spiral with a hot-air balloon, a heart and a firework, halfway through toppling](screenshot.jpg)](https://hwiguna.github.io/DominoTopple/)

**[▶ Run it live](https://hwiguna.github.io/DominoTopple/)**, turn your sound on, and press **Topple**.

- **The build:** a two-loop spiral sets off a staircase and bridge, a firework, a heart, a line that splits into six and rejoins, and finally a hot-air balloon.
- **The physics:** every fall is simulated, and nothing is animated by hand. Each domino only tips about its front edge, which keeps thousands of them cheap.
- **The sound:** no recordings. Each click is synthesized and timed to an actual hit, and it gets richer and louder as more dominoes fall at once.
- **The camera:** cuts between overviews, chases and a shot for each section. Pick **Free** or drag to look around yourself.

## Running locally

There's nothing to install or build. Serve the folder and open <http://localhost:8000>:

```
python -m http.server
```

three.js loads from a CDN, so you need to be online.

## Credits

Inspired by the wonderful domino art of [Hevesh5](https://www.youtube.com/@Hevesh5).

## License

MIT (see [LICENSE](LICENSE)).
