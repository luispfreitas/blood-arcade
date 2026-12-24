# Blood Arcade

Small browser games written in [Blood](https://github.com/anomalyco/blood) 0.0.19. Each game is pure, safe Blood
compiled to a WebAssembly file that imports nothing. A thin page of plain JavaScript shows its picture, plays its
sound and passes on the buttons. No engine, no libraries, no image or sound files.

## Games

| | |
|---|---|
| [![Football: Bloody Hell! title screen](football-bloody-hell/docs/screenshots/frame-title.png)](football-bloody-hell/) | **[Football: Bloody Hell!](football-bloody-hell/)**<br>3v3 arcade football, Vampire FC against Plasma FC, with a beating heart for a ball. One or two players, on keyboard, gamepads or a touch screen. |
| [![Four moments of a day in Bloody Noon](bloody-noon/docs/screenshots/day.png)](bloody-noon/) | **[Bloody Noon](bloody-noon/)**<br>You are a vampire and it is morning. Stay in the shade, bite whoever comes close and last until sunset. One player, on keyboard, gamepad or a touch screen. |
| [![Four rounds of one match of Sappers](sappers/docs/screenshots/match.png)](sappers/) | **[Sappers](sappers/)**<br>Two miners blast tunnels, swing on hooks and bring the ceiling down on each other, in a cavern that keeps every hole. One or two players, on keyboard, gamepads or a touch screen. |
| [![Four moments of a night in Hell & High Water](hell-and-high-water/docs/screenshots/night.png)](hell-and-high-water/) | **[Hell & High Water](hell-and-high-water/)**<br>Fly a water-bomber helicopter over a burning night valley where every pixel of fire and water is simulated, and save what you can before the rain. One player, on keyboard, gamepad or a touch screen. |
| [![The same second of one night in four watches of Night Watch of One](night-watch-of-one/docs/screenshots/night.png)](night-watch-of-one/) | **[Night Watch of One](night-watch-of-one/)**<br>Hold a beating heart until dawn, six times over, beside all your earlier selves. A new night every day, and links that hold a whole one. One player, on keyboard, gamepad or a touch screen. |

## Play

The built games are in the repository, so there is nothing to install. Serve a game's `web/` folder and open it:

```sh
python3 -m http.server 8080 --directory football-bloody-hell/web
# http://localhost:8080/
```

## Layout

One folder per game. Each stands on its own, with its source, tests, docs and `workspace.blood`, and nothing is shared
between them. Run a game's commands from its own folder; its README explains how to build and test it.

## In an arcade page

A game's `web/` folder works on its own and as a cartridge in an arcade page. For that, `web/site-adapter.js`
adds the game to `window.Arcade.carts`: a name, a colour, an icon, a line of help and `mount(stage)`, which puts the
game into the page in a frame and returns a function that takes it out again.

- The game fills the stage and brings its own touch controls. Its page hides everything else with `?embed=1`.
- The arcade and the game share one sound setting, `lf_arcade_mute` in `localStorage` (`1` is muted).
- Escape pauses. On the title and the pause screen the game sends the page the message `{ type: 'arcade:eject' }`,
  and the adapter turns it into an Escape on the page, which leads back to the cartridges.
- The colour is dark enough for light text.

## Licence

[MIT](LICENSE)
