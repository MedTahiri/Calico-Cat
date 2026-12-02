// Animation clips for each skin.
//
// The behaviour code only knows clip *names* (sit, walk, run, sleep, ...);
// each skin maps those names onto the frames that tools/extract_frames.py
// produced (files are named <anim>_<index>.png inside skins/<skin>/).
//
//   frames : list of [anim, index]
//   fps    : playback speed
//   loop   : loop forever (otherwise the clip ends on its last frame)
//   fade   : cross-fade time between frames in ms (smooths slow clips)

const seq = (anim, idx) => idx.map(i => [anim, i]);

export const SKINS = {
    calico: {
        label: 'Calico',
        clips: {
            sit:     {frames: seq('idle', [0, 1, 6, 7, 6, 1]), fps: 2.2, loop: true, fade: 220},
            blink:   {frames: seq('idle', [4, 3, 4, 0]), fps: 9, fade: 50},
            content: {frames: seq('idle', [4, 3, 3, 3, 3, 3, 4]), fps: 3, fade: 120},
            grumpy:  {frames: seq('idle', [2, 2, 2, 2, 5, 5, 2]), fps: 2.5, fade: 150},
            look:    {frames: seq('look', [0, 1, 2, 2, 1, 0]), fps: 2.2, fade: 200},
            walk:    {frames: seq('walk', [0, 1, 2, 3, 4, 5, 6]), fps: 9, loop: true},
            run:     {frames: seq('run', [0, 1, 2, 3, 4, 5, 6]), fps: 14, loop: true},
            crouch:  {frames: seq('jump', [0]), fps: 1},
            airUp:   {frames: seq('jump', [1]), fps: 1},
            airDown: {frames: seq('jump', [1]), fps: 1},
            reach:   {frames: seq('jump', [2]), fps: 1},
            land:    {frames: seq('jump', [3]), fps: 1},
            dangle:  {frames: seq('jump', [2]), fps: 1},
            sleep:   {frames: seq('sleep', [0, 1, 2, 1]), fps: 0.9, loop: true, fade: 600},
            yawn:    {frames: seq('yawn', [0, 0, 0]), fps: 2, fade: 250},
            stretch: {frames: seq('stretch', [0, 1, 2, 2, 3]), fps: 2.5, fade: 200},
            play:    {frames: seq('paw', [0, 1, 2, 3, 2, 3, 1, 0]), fps: 6, fade: 60},
            play2:   {frames: seq('paw', [0, 1, 2, 1, 2, 3, 0]), fps: 6, fade: 60},
        },
    },
    calico_kitten: {
        label: 'Calico kitten',
        clips: {
            sit:     {frames: seq('idle', [0, 1, 2, 3, 2, 1]), fps: 2.4, loop: true, fade: 220},
            blink:   {frames: seq('idle', [4, 5, 6]), fps: 9, fade: 50},
            content: {frames: seq('idle', [4, 5, 5, 5, 5, 5, 4]), fps: 3, fade: 120},
            grumpy:  {frames: seq('look', [4, 4, 5, 5, 5, 4]), fps: 2, fade: 200},
            look:    {frames: seq('look', [0, 1, 2, 3, 2, 1, 0]), fps: 2.4, fade: 200},
            walk:    {frames: seq('walk', [0, 1, 2, 3, 4, 5, 6]), fps: 10, loop: true},
            run:     {frames: seq('run', [0, 1, 2, 3, 4, 5, 6]), fps: 14, loop: true},
            crouch:  {frames: seq('pounce', [1]), fps: 1},
            airUp:   {frames: seq('pounce', [2]), fps: 1},
            airDown: {frames: seq('pounce', [3]), fps: 1},
            reach:   {frames: seq('pounce', [3]), fps: 1},
            land:    {frames: seq('pounce', [5]), fps: 1},
            dangle:  {frames: seq('run', [1]), fps: 1},
            sleep:   {frames: seq('sleep', [0, 1, 2, 3, 4, 5, 4, 3, 2, 1]), fps: 1.6, loop: true, fade: 450},
            yawn:    {frames: seq('yawn', [0, 1, 2, 2, 1, 3]), fps: 2.5, fade: 200},
            stretch: {frames: seq('stretch', [0, 1, 2, 2]), fps: 2.5, fade: 200},
            play:    {frames: seq('roll', [0, 1, 2, 3, 4, 5, 4, 5, 6]), fps: 4.5, fade: 120},
            play2:   {frames: seq('pounce', [0, 1, 1, 2, 3, 4, 5, 6]), fps: 6, fade: 60},
        },
    },
};

export const DEFAULT_SKIN = 'calico';
