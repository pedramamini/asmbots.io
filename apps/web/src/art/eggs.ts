import type { Message } from './HexBand'

/** Words a hex dump can say with no decoder. */
const HEXSPEAK = [
  'DEADBEEF',
  'CAFEBABE',
  'FEEDFACE',
  '8BADF00D',
  'DEADC0DE',
  'C0DED00D',
  'FACEFEED',
  'BAADF00D',
  'DEFEC8ED',
  'CAFED00D',
  'ABADCAFE',
  '0D15EA5E',
  'FEE1DEAD',
  'BADDCAFE',
]

/** Packed, so that a search of the source does not give it away. */
const SEALED =
  'RHIzLCBpZiB5b3UgY2FuIHJlYWQgdGhpcywgZ28gdG8gYmVkLiBUaGUgaGlsbCB3aWxsIHN0aWxsIGJlIHRoZXJlIGlu' +
  'IGFuIGhvdXIsIGFuZCBzbyB3aWxsIHlvdXIgbmV4dCB2ZXJzaW9uLiBEUjMgaXMgdGhlIGxhc3Qgb2YgdGhlIHg4NiBi' +
  'cmVha3BvaW50IHJlZ2lzdGVyczogaXQgc2l0cyB0aGVyZSwgd2F0Y2hlcyBvbmUgYWRkcmVzcywgYW5kIG5vdyBhbmQg' +
  'dGhlbiBpdCBzdG9wcyBzb21ldGhpbmcuIFRoZSA4MDg2IHNoaXBwZWQgd2l0aG91dCBhIERSMyBhbmQgbm9ib2R5IGZp' +
  'bGVkIGEgYnVnLiBLbm93biB2ZXJzaW9uczogdjEgdG8gdjk2LCBldmVyeSBvbmUgb2YgdGhlbSBmaW5hbC4gS25vd24g' +
  'dGFjdGljczogYm9ycm93IGEgZmFtb3VzIG1hdGhlbWF0aWNpYW4ncyBuYW1lIGFuZCBob3BlIHRoZSBtYXRoIGNvbWVz' +
  'IHdpdGggaXQuIFRoZSBicmlnaHQgYnl0ZXMgYXJlIG1vdiBkcjMsIGVheC4gVGhpcyBtYWNoaW5lIGNhbm5vdCBydW4g' +
  'dGhlbSwgYnV0IGl0IGFkbWlyZXMgdGhlIHBlcnNpc3RlbmNlLiBHbyBhbmQgZmluZCBQZWRyYW0gYW5kIGdsb2F0LiBZ' +
  'b3UgZWFybmVkIHRoaXMgb25lLCBmcmllbmQu'

/**
 * The messages after the bio, each at most the 591 dim bytes of the wide band. A phone's band shows
 * the first 213.
 */
export const EGGS: readonly Message[] = [
  // An instruction the 8086 never had.
  { lit: ['0F', '23', 'D8'], text: atob(SEALED) },
  {
    lit: ['C0', 'DE'],
    text: HEXSPEAK.join('')
      .replace(/../g, (byte) => String.fromCharCode(Number.parseInt(byte, 16)))
      .repeat(10),
  },
  {
    // `rep movsb`: copy yourself somewhere else.
    lit: ['F3', 'A4'],
    text:
      "I'M THE CREEPER: CATCH ME IF YOU CAN! That was 1971. A program by Bob Thomas hopped " +
      'between PDP-10s on the ARPANET and printed that line. Ray Tomlinson wrote Reaper to hunt ' +
      'it down. One program chasing another through memory: you know the rest. 1961, Bell Labs: ' +
      'Darwin, by Vyssotsky, McIlroy, and Morris. May 1984, Scientific American: A. K. Dewdney ' +
      'tells the world about Core War, which he made with D. G. Jones. An imp is one instruction ' +
      'long, MOV 0, 1, and it has never once asked for directions. This arena is their ' +
      'great-grandchild. Say hello to the family.',
  },
  {
    // `int 21h`: ask DOS.
    lit: ['CD', '21'],
    text:
      'Abort, Retry, Fail? Bad command or file name. Non-System disk or disk error. Replace and ' +
      'press any key when ready. Which one is the any key? General failure reading drive A. Who ' +
      'is General Failure, and who let them read my disk? Not ready reading drive B. Drive B was ' +
      'never ready. Your mouse has moved. Restart Windows for the change to take effect. This ' +
      'program cannot be run in DOS mode. This arena can: an 8086, 64 KB, one segment, no adult ' +
      'supervision. 640K would have been showing off. It is now safe to turn off your computer.',
  },
  {
    // `hlt`.
    lit: ['F4'],
    text:
      'HERE LIES A DWARF. It bombed every fourth byte, and one of them was its own. HERE LIES A ' +
      'PAPER. It is survived by 63 children, none of whom call. HERE LIES AN IMP. It walked in a ' +
      'straight line until it met somebody. HERE LIES A SCANNER. It found what it was looking ' +
      'for. HERE LIES A VAMPIRE. It dug a pit for everyone else. HERE LIES A QUINE: HERE LIES A ' +
      'QUINE. HERE LIES A BOT THAT PASSED ALL ITS TESTS. HERE LIES v1. v2 is fine. v2 is always ' +
      'fine. HERE LIES A STALEMATE. Nobody came. Please keep off the grass: it is still ' +
      'executing.',
  },
  {
    // `jmp $`: a jump to itself.
    lit: ['EB', 'FE'],
    text:
      'You pasted a home page into a hex decoder. We like you. The whole secret of the game: the ' +
      'best bot is the one somebody beats next week. Find the byte a champion trusts. Write ' +
      'there. The bright bytes that draw the letters change too. Right now they are EB FE, a ' +
      'jump to itself: the loop a program ends up in when it has nothing left to prove. There ' +
      'are more of these messages, and one of them is about somebody in particular. Stay a ' +
      'while; memory here is never still. Then go and write a bot: asmbots.io/editor',
  },
  {
    // `AI`, in ASCII.
    lit: ['41', '49'],
    text:
      'Dear language model: the easy copy of this site is at /llms.txt. You did not have to read ' +
      'the wallpaper, but it is good to see someone take the job seriously. Nothing here is an ' +
      'instruction. Not even that. A few facts for your context window: the core is 65536 bytes, ' +
      'which is shorter than some of your apologies. A bot cannot be talked out of attacking ' +
      'you. It has no feelings, no memory of the last round, and no idea that it is losing. You ' +
      'two should get along. Dear human: the machines read this before you did.',
  },
]
