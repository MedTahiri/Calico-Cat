# Calico Cat: a desktop pet for GNOME (Fedora / Wayland)

A little calico cat that lives on your desktop. It walks, runs, jumps up onto
window title bars, naps on the taskbar (the bottom of the screen / top of your
dock), yawns and stretches, plays, chases your mouse cursor and reacts when you
click, pet or pick it up.

![Calico Cat on the desktop](docs/demo.gif)

Full demo video: [docs/demo.mp4](docs/demo.mp4)

It is a GNOME Shell extension. On Wayland, ordinary apps can't stay above other
windows, place themselves anywhere on screen or see the cursor everywhere; the
shell can. The cat is drawn above all windows with no window, no taskbar entry
and no background. Only the cat itself takes clicks, so it never gets in the way
of your work. It hides when an app goes fullscreen and while the Activities
overview is open.

## Install

    ./install.sh

Then **log out and back in once**. GNOME on Wayland only loads new extensions
at login. Later updates also need a re-login, or you can toggle the extension
off and on in the *Extensions* app.

Remove it with `./uninstall.sh`.

## Playing with the cat

| You do                                   | The cat...                                                         |
|------------------------------------------|--------------------------------------------------------------------|
| Click it                                 | meows, hops, shows hearts or plays (sleeping: startled awake)      |
| Click it a lot                           | hisses and runs off for a while                                    |
| Rub the pointer back and forth over it   | gets petted: hearts, purrs, gets cosy and sleepy                   |
| Drag it                                  | dangles from your pointer; let go to drop it or gently throw it    |
| Wiggle the cursor quickly near it        | starts hunting the cursor: stalks it, runs to it, pounces at it    |
| Right-click it                           | menu with its name and mood, Pet, Play, Feed, Yarn ball, Sleep/Wake, Come here, Laser pointer, Chase toggle, Settings |
| Feed it                                  | a bowl appears; it trots over, munches (nom, crunch) and gets sleepy |
| Yarn ball                                | it chases and bats the ball around; you can drag and throw the ball too (right-click the ball to put it away) |
| Laser pointer                            | your cursor gets a red dot; the cat stalks it, wiggles its rear and pounces |
| Step away from the computer              | it curls up for a nap, then yawns, stretches and comes to say hello when you're back |

On its own it wanders around and sits and looks about. It does zoomies,
stretches and plays, and jumps between the floor and window tops (riding along
if you move the window). When it gets sleepy it usually heads down to the
taskbar, yawns, curls up and sleeps for a few minutes. With several monitors
side by side, it jumps across to visit the other screens, follows the cursor
there, and you can also carry it over by dragging. It gets sleepier at
night.

It also notices what's going on around it. When a notification pops up it
looks up and paws at it. Now and then it walks off the edge of the screen and
peeks back in head-first. Sometimes it climbs onto the window you are working
in, as if curious about what you're doing.

It has a slow mood that is kept between sessions. Over a few hours it gets
hungry and comes asking for food. If you ignore it, it gets lonely: clingy, or
a bit grumpy. If you pet and play with it a lot, it purrs more and follows you
around.

## Settings

`gnome-extensions prefs calico-cat@desktop-pet` (or *Settings…* in the cat's
menu):

* Sprite set: **Calico** (from `Calico Cat Desktop Pet Sprite Sheet.png`) or
  **Calico kitten** (from the second sheet, with a belly-roll and a pounce)
* Name: shown in its speech bubbles and menu
* Size, Energy, Chase the cursor, Walk on windows, Bubbles, Notice notifications
* Nap while you are away, and after how many minutes

## How it's built

* `assets/src/`: the original sprite sheets.
* `tools/extract_frames.py`: finds every sprite in the sheets
  (connected components of the alpha channel) and removes the soft glow baked
  into the sheet. It then places each frame on a shared square canvas with the
  same scale and a common foot anchor (centre of mass horizontally, shared
  baseline per clip), so animations don't jitter or change size. It writes
  `extension/skins/<skin>/` plus `skin.json` (frame counts, per-frame click
  boxes). Re-run it after editing the sheets.
* `extension/skins.js`: animation clips (frame order, speed, crossfade)
  for each sprite set.
* `extension/toys.js`: the yarn ball (with bounce and roll physics), the laser
  dot and the food bowl, drawn with cairo.
* `extension/sprite.js`: draws the frames, with cross-fades between frames and
  between clips so transitions look smooth.
* `extension/world.js`: floors (the work area bottom of each monitor) and the
  visible top edges of windows.
* `extension/cat.js`: behaviour state machine, physics (accelerating walk/run,
  crouch → ballistic jump → landing), sleepiness, curiosity and interaction.
