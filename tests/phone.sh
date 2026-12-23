#!/usr/bin/env bash
# Starts an Android emulator on GitHub's Linux machine and runs tests/phone.mjs against crm-test.apk.
set -euo pipefail
image='system-images;android-34;google_apis;x86_64'
bin="$ANDROID_HOME/cmdline-tools/latest/bin"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$bin:$PATH" ANDROID_AVD_HOME="$HOME/.android/avd"
mkdir -p "$ANDROID_AVD_HOME" phone-shots
sudo chmod 666 /dev/kvm
yes 2>/dev/null | sdkmanager --install emulator platform-tools "$image" > /dev/null || true
echo no | avdmanager create avd -n test -k "$image" -d pixel_6 --force
emulator -avd test -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect -memory 3072 > phone-shots/emulator.txt 2>&1 &
timeout 300 adb wait-for-device
timeout 300 bash -c 'until [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d "\r")" = 1 ]; do sleep 3; done'
for s in window_animation_scale transition_animation_scale animator_duration_scale; do adb shell settings put global $s 0; done
adb install crm-test.apk
status=0; node tests/phone.mjs || status=$?
adb logcat -d -s ReactNativeJS:V AndroidRuntime:E > phone-shots/log.txt || true
[ $status = 0 ] || tail -40 phone-shots/log.txt
adb emu kill || true
exit $status
