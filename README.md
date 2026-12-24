# Blood Arcade

Small browser games written in [Blood](https://github.com/anomalyco/blood) 0.0.19. Each game is pure, safe Blood
compiled to a WebAssembly file that imports nothing. A thin page of plain JavaScript shows its picture, plays its
sound and passes on the buttons. No engine, no libraries, no image or sound files.

## Games

| | |
|---|---|
| [![Football: Bloody Hell! title screen](football-bloody-hell/docs/screenshots/frame-title.png)](football-bloody-hell/) | **[Football: Bloody Hell!](football-bloody-hell/)**<br>3v3 arcade football, Vampire FC against Plasma FC, with a beating heart for a ball. One or two players, on keyboard, gamepads or a touch screen. |

## Play

The built games are in the repository, so there is nothing to install. Serve a game's `web/` folder and open it:

```sh
python3 -m http.server 8080 --directory football-bloody-hell/web
# http://localhost:8080/
```

## Layout

One folder per game. Each stands on its own, with its source, tests, docs and `workspace.blood`, and nothing is shared
between them. Run a game's commands from its own folder; its README explains how to build and test it.

## Licence

[MIT](LICENSE)
