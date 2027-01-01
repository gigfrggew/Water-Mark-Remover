#!/usr/bin/env bash
# Makes the small videos in tests/fixtures/video. Needs ffmpeg. They are kept in the repository, so this is only for changing them.
# Each has a white "watermark" at x 200-280, y 120-150 of a 320 x 180 picture.
cd "$(dirname "$0")/../tests/fixtures/video" || exit 1
MARK="drawbox=x=200:y=120:w=80:h=30:color=white:t=fill,format=yuv420p"
make() { # name, seconds, red, green, blue, then extra ffmpeg options
  local name=$1 seconds=$2 r=$3 g=$4 b=$5; shift 5
  ffmpeg -y -loglevel error -f lavfi -i "color=black:s=320x180:r=24:d=$seconds,format=gbrp,geq=r='$r':g='$g':b='$b',$MARK" \
    -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=$seconds" "$@" "$name"
}
H264="-c:v libx264 -crf 20 -preset slow"
make still.mp4 3 '110+50*sin(X/9)' '110+50*cos(Y/7)' '100+30*sin((X+Y)/11)' $H264 -c:a aac -b:a 64k
make moving.mp4 1.5 '110+50*sin((X+6*N)/9)' '110+50*cos(Y/7)' '100+30*sin((X+6*N+Y)/11)' $H264 -c:a aac -b:a 64k
make scenes.mp4 3 'if(lt(N,24),120+40*sin(X/9),if(lt(N,48),30,60))' 'if(lt(N,24),100,if(lt(N,48),60+20*sin(Y/8),140))' 'if(lt(N,24),60,if(lt(N,48),150,50+20*sin(X/12)))' $H264 -c:a aac -b:a 64k
make clip.webm 1.5 '110+50*sin(X/9)' '110+50*cos(Y/7)' '100' -c:v libvpx-vp9 -b:v 300k -c:a libopus -b:a 48k
make old-format.mp4 1 '110' '110' '100' -c:v mpeg4 -q:v 5 -an
ffmpeg -y -loglevel error -f lavfi -i "color=gray:s=64x36:r=1:d=130,format=yuv420p" $H264 long.mp4
# Like a phone held upright: stored sideways with a "turn me" note, and uneven times between frames.
ffmpeg -y -loglevel error -i still.mp4 -t 2 -vf "select='not(mod(n,5))+mod(n,2)',transpose=2" -fps_mode vfr $H264 -c:a copy side.mp4
ffmpeg -y -loglevel error -display_rotation:v:0 -90 -i side.mp4 -c copy phone.mov && rm side.mp4
