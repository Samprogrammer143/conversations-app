# Makes a WSL distro (Ubuntu or Debian) the throwaway SSH machine the server tests use. As root in it:
#   sh ssh-machine.sh
# Only this PC reaches it (127.0.0.1:2222). Its user's password is for tests only.
set -e; export DEBIAN_FRONTEND=noninteractive
command -v sshd >/dev/null || { apt-get update -qq; apt-get install -y -qq openssh-server ca-certificates curl git >/dev/null 2>&1; }
id sam >/dev/null 2>&1 || { useradd -m -s /bin/bash sam; echo "sam:${PIGEON_TEST_PASSWORD:-only-a-test-1}" | chpasswd; }
mkdir -p /home/sam/code/api /home/sam/code/web /run/sshd; chown -R sam:sam /home/sam/code
[ -d /home/sam/code/api/.git ] || su sam -c 'cd ~/code/api && git init -q && echo hello > README.md'
pgrep -x sshd >/dev/null || /usr/sbin/sshd -p 2222 -o ListenAddress=127.0.0.1 -o PasswordAuthentication=yes -o KbdInteractiveAuthentication=no
