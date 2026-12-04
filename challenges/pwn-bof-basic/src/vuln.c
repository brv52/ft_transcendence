// pwn-bof-basic: classic stack buffer overflow into a win() function.
// Build: gcc -O0 -fno-stack-protector -o vuln vuln.c   (see Dockerfile)
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

// Only raw write(2) calls: works even when reached with a misaligned stack.
static void say(const char *s) { write(STDOUT_FILENO, s, strlen(s)); }

void win(void) {
  const char *flag = getenv("FLAG");
  say("Access granted: ");
  say(flag ? flag : "FLAG{local_test_flag}");
  say("\n");
  _exit(0);
}

void vuln(void) {
  char name[64];
  say("What's your name? ");
  ssize_t n = read(STDIN_FILENO, name, 256);  // BUG: reads up to 256 bytes into a 64-byte buffer
  if (n <= 0) _exit(1);
  say("Nice to meet you.\n");
}

int main(void) {
  setvbuf(stdout, NULL, _IONBF, 0);
  alarm(30);
  printf("[debug] win() is at %p\n", (void *)win);
  vuln();
  say("Bye!\n");
  return 0;
}
