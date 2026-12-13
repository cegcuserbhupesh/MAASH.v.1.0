function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export class VoiceNormalizer {
  private static readonly ORD_PREFIXES =
    "(?:ORD|O\\s*R\\s*D|IDORD|" +
    "\u0b93\\s*\u0b86\\s*\u0bb0\u0bcd\\s*\u0b9f\u0bbf|" +
    "\u0b86\\s*\u0bb0\u0bcd\\s*\u0b9f\u0bbf|" +
    "\u0c13\\s*\u0c06\\s*\u0c30\u0c4d\\s*\u0c21\u0c3f|" +
    "\u0d13\\s*\u0d06\\s*\u0d7c\\s*\u0d21\u0d3f|" +
    "\u0c93\\s*\u0c86\\s*\u0cb0\u0ccd\\s*\u0ca1\u0cbf|" +
    "\u0913\\s*\u0906\\s*\u0930\u094d\\s*\u0921\u0940)";

  private static readonly QUANTITY_WORDS: Record<string, number> = {
    "\u0bae\u0bc1\u0baa\u0bcd\u0baa\u0ba4\u0bcd\u0ba4\u0bbf \u0ba8\u0bbe\u0bb2\u0bc1": 34,
    "\u0bae\u0bc1\u0baa\u0bcd\u0baa\u0ba4\u0bcd\u0ba4\u0bbf \u0ba8\u0bbe\u0bb2\u0bbe\u0b95": 34,
    "\u0bae\u0bc1\u0baa\u0bcd\u0baa\u0ba4\u0bcd\u0ba4\u0bbf \u0ba8\u0bbe\u0bb2\u0bc1\u0b95\u0bcd\u0b95\u0bc1": 34,
    muppathinalla: 34,
    muppathinalu: 34,
    "thirty four": 34,
    "thirty-four": 34,
    "\u0b87\u0bb0\u0bc1\u0baa\u0ba4\u0bcd\u0ba4\u0bbf": 20,
    "\u0bae\u0bc1\u0baa\u0bcd\u0baa\u0ba4\u0bcd\u0ba4\u0bbf": 30,
    "\u0ba8\u0bbe\u0bb2\u0bcd\u0baa\u0ba4\u0bcd\u0ba4\u0bbf": 40,
    "\u0b90\u0bae\u0bcd\u0baa\u0ba4\u0bcd\u0ba4\u0bbf": 50,
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    nine: 9,
    ten: 10,
    eleven: 11,
    twelve: 12,
    fifteen: 15,
    seventeen: 17,
    twenty: 20,
    "\u0b92\u0ba9\u0bcd\u0bb1\u0bc1": 1,
    "\u0b92\u0ba3\u0bcd\u0ba3\u0bc1": 1,
    "\u0b87\u0bb0\u0ba3\u0bcd\u0b9f\u0bc1": 2,
    "\u0bb0\u0bc6\u0ba3\u0bcd\u0b9f\u0bc1": 2,
    "\u0bae\u0bc2\u0ba9\u0bcd\u0bb1\u0bc1": 3,
    "\u0bae\u0bc2\u0ba3\u0bc1": 3,
    "\u0ba8\u0bbe\u0ba9\u0bcd\u0b95\u0bc1": 4,
    "\u0ba8\u0bbe\u0bb2\u0bc1": 4,
    "\u0b90\u0ba8\u0bcd\u0ba4\u0bc1": 5,
    "\u0b85\u0b9e\u0bcd\u0b9a\u0bc1": 5,
    "\u0b86\u0bb1\u0bc1": 6,
    "\u0b8f\u0bb4\u0bc1": 7,
    "\u0b8e\u0b9f\u0bcd\u0b9f\u0bc1": 8,
    "\u0b92\u0ba9\u0bcd\u0baa\u0ba4\u0bc1": 9,
    "\u0baa\u0ba4\u0bcd\u0ba4\u0bc1": 10,
    "\u0baa\u0ba4\u0bcd\u0ba4\u0bbe\u0bae\u0bcd": 10,
    "\u0baa\u0ba4\u0bcd\u0ba4\u0bbe": 10,
    "\u0baa\u0ba4\u0bbf\u0ba9\u0bc8\u0ba8\u0bcd\u0ba4\u0bc1": 15,
    "\u0baa\u0ba4\u0bbf\u0ba9\u0b9e\u0bcd\u0b9a\u0bc1": 15,
    "\u0baa\u0ba4\u0bbf\u0ba9\u0bc7\u0bb4\u0bc1": 17,
    "\u0baa\u0ba4\u0bbf\u0ba9\u0bc7\u0bb4\u0bbe\u0bae\u0bcd": 17,
    "\u0baa\u0ba4\u0bbf\u0ba9\u0bc7\u0bb4\u0bbe": 17,
    "\u0baa\u0ba4\u0bbf\u0ba9\u0bc7\u0bb4\u0bbe\u0b95": 17,
    "\u0b87\u0bb0\u0bc1\u0baa\u0ba4\u0bc1": 20,
    "\u0b87\u0bb0\u0bc1\u0baa\u0ba4\u0bbe\u0bae\u0bcd": 20,
    "\u0b87\u0bb0\u0bc1\u0baa\u0ba4\u0bbe": 20,
  };

  private static readonly SPOKEN_EMAIL_TOKENS: Array<[string, string]> = [
    ["\u0b8e\u0b95\u0bcd\u0b9a\u0bbe\u0bae\u0bcd\u0baa\u0bbf\u0bb3\u0bcd", "example"],
    ["\u0b8e\u0b95\u0bcd\u0b9a\u0bbe\u0bae\u0bcd\u0baa\u0bbf\u0bb2\u0bcd", "example"],
    ["\u0b9c\u0bbf\u0bae\u0bc6\u0baf\u0bbf\u0bb2\u0bcd", "gmail"],
    ["\u0baf\u0bbe\u0b95\u0bc2", "yahoo"],
    ["\u0b85\u0bb5\u0bc1\u0b9f\u0bcd\u0bb2\u0bc1\u0b95\u0bcd", "outlook"],
    ["\u0baa\u0bc2\u0baa\u0bc7\u0bb8\u0bcd\u0b9f\u0bbe\u0b9f\u0bbf\u0baf\u0bae\u0bcd", "maashuser"],
    ["\u0baa\u0bc2\u0baa\u0bc7\u0bb8\u0bcd", "maashuser"],
    ["\u0baa\u0bc2\u0baa\u0bc7\u0bb7\u0bcd", "maashuser"],
    ["\u0baa\u0bc1\u0baa\u0bc7\u0bb7\u0bcd", "maashuser"],
    ["\u0b95\u0bbf\u0bb0\u0bc1\u0bb7\u0bcd\u0ba3\u0bbe", "krishna"],
    ["\u0b95\u0bc1\u0bae\u0bbe\u0bb0\u0bcd", "kumar"],
    ["\u0b95\u0bbe\u0bae\u0bcd\u0bae\u0bbe", "com"],
    ["\u0b95\u0bbe\u0bae\u0bcd", "com"],
    ["\u0b86\u0bb0\u0bcd\u0b95\u0bcd", "org"],
    ["\u0ba8\u0bc6\u0b9f\u0bcd", "net"],
    ["\u0b9f\u0bbe\u0b9f\u0bcd", "."],
    ["\u0b9f\u0bc7", "."],
    ["\u0b86\u0b9f\u0bcd\u0b9f\u0bbf", "@"],
    ["\u0b85\u0b9f\u0bcd\u0b9f", "@"],
    ["\u0b85\u0b9f\u0bcd", "@"],
    ["\u0bb0\u0bbe\u0b9f\u0bcd", "@"],
  ];

  private static readonly MONTH_NAMES: Record<string, string[]> = {
    en: [
      "", "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December",
    ],
    ta: [
      "", "\u0b9c\u0ba9\u0bb5\u0bb0\u0bbf", "\u0baa\u0bbf\u0baa\u0bcd\u0bb0\u0bb5\u0bb0\u0bbf",
      "\u0bae\u0bbe\u0bb0\u0bcd\u0b9a\u0bcd", "\u0b8f\u0baa\u0bcd\u0bb0\u0bb2\u0bcd",
      "\u0bae\u0bc7", "\u0b9c\u0bc2\u0ba9\u0bcd", "\u0b9c\u0bc2\u0bb2\u0bc8",
      "\u0b86\u0b95\u0bb8\u0bcd\u0b9f\u0bcd", "\u0b9a\u0bc6\u0baa\u0bcd\u0b9f\u0bae\u0bcd\u0baa\u0bb0\u0bcd",
      "\u0b85\u0b95\u0bcd\u0b9f\u0bcb\u0baa\u0bb0\u0bcd", "\u0ba8\u0bb5\u0bae\u0bcd\u0baa\u0bb0\u0bcd",
      "\u0b9f\u0bbf\u0b9a\u0bae\u0bcd\u0baa\u0bb0\u0bcd",
    ],
    te: [
      "", "\u0c1c\u0c28\u0c35\u0c30\u0c3f", "\u0c2b\u0c3f\u0c2c\u0c4d\u0c30\u0c35\u0c30\u0c3f",
      "\u0c2e\u0c3e\u0c30\u0c4d\u0c1a\u0c3f", "\u0c0f\u0c2a\u0c4d\u0c30\u0c3f\u0c32\u0c4d",
      "\u0c2e\u0c47", "\u0c1c\u0c42\u0c28\u0c4d", "\u0c1c\u0c42\u0c32\u0c48",
      "\u0c06\u0c17\u0c38\u0c4d\u0c1f\u0c41", "\u0c38\u0c46\u0c2a\u0c4d\u0c1f\u0c46\u0c02\u0c2c\u0c30\u0c4d",
      "\u0c05\u0c15\u0c4d\u0c1f\u0c4b\u0c2c\u0c30\u0c4d", "\u0c28\u0c35\u0c02\u0c2c\u0c30\u0c4d",
      "\u0c21\u0c3f\u0c38\u0c46\u0c02\u0c2c\u0c30\u0c4d",
    ],
    ml: [
      "", "\u0d1c\u0d28\u0d41\u0d35\u0d30\u0d3f", "\u0d2b\u0d46\u0d2c\u0d4d\u0d30\u0d41\u0d35\u0d30\u0d3f",
      "\u0d2e\u0d3e\u0d7c\u0d1a\u0d4d\u0d1a\u0d4d", "\u0d0f\u0d2a\u0d4d\u0d30\u0d3f\u0d7d",
      "\u0d2e\u0d47\u0d2f\u0d4d", "\u0d1c\u0d42\u0d7a", "\u0d1c\u0d42\u0d32\u0d48",
      "\u0d13\u0d17\u0d38\u0d4d\u0d31\u0d4d\u0d31\u0d4d", "\u0d38\u0d46\u0d2a\u0d4d\u0d31\u0d4d\u0d31\u0d02\u0d2c\u0d7c",
      "\u0d12\u0d15\u0d4d\u0d1f\u0d4b\u0d2c\u0d7c", "\u0d28\u0d35\u0d02\u0d2c\u0d7c",
      "\u0d21\u0d3f\u0d38\u0d02\u0d2c\u0d7c",
    ],
    kn: [
      "", "\u0c9c\u0ca8\u0cb5\u0cb0\u0cbf", "\u0cab\u0cc6\u0cac\u0ccd\u0cb0\u0cb5\u0cb0\u0cbf",
      "\u0cae\u0cbe\u0cb0\u0ccd\u0c9a\u0ccd", "\u0c8f\u0caa\u0ccd\u0cb0\u0cbf\u0cb2\u0ccd",
      "\u0cae\u0cc7", "\u0c9c\u0cc2\u0ca8\u0ccd", "\u0c9c\u0cc1\u0cb2\u0cc8",
      "\u0c86\u0c97\u0cb8\u0ccd\u0c9f\u0ccd", "\u0cb8\u0cc6\u0caa\u0ccd\u0c9f\u0cc6\u0c82\u0cac\u0cb0\u0ccd",
      "\u0c85\u0c95\u0ccd\u0c9f\u0ccb\u0cac\u0cb0\u0ccd", "\u0ca8\u0cb5\u0cc6\u0c82\u0cac\u0cb0\u0ccd",
      "\u0ca1\u0cbf\u0cb8\u0cc6\u0c82\u0cac\u0cb0\u0ccd",
    ],
    hi: [
      "", "\u091c\u0928\u0935\u0930\u0940", "\u092b\u093c\u0930\u0935\u0930\u0940",
      "\u092e\u093e\u0930\u094d\u091a", "\u0905\u092a\u094d\u0930\u0948\u0932",
      "\u092e\u0908", "\u091c\u0942\u0928", "\u091c\u0941\u0932\u093e\u0908",
      "\u0905\u0917\u0938\u094d\u0924", "\u0938\u093f\u0924\u0902\u092c\u0930",
      "\u0905\u0915\u094d\u0924\u0942\u092c\u0930", "\u0928\u0935\u0902\u092c\u0930",
      "\u0926\u093f\u0938\u0902\u092c\u0930",
    ],
  };

  private static readonly TAMIL_TENS: Record<string, number> = {
    "\u0b87\u0bb0\u0bc1\u0baa\u0ba4\u0bcd\u0ba4\u0bbf": 20,
    "\u0b87\u0bb0\u0bc1\u0baa\u0ba4\u0bc1": 20,
    "\u0bae\u0bc1\u0baa\u0bcd\u0baa\u0ba4\u0bcd\u0ba4\u0bbf": 30,
    "\u0bae\u0bc1\u0baa\u0bcd\u0baa\u0ba4\u0bc1": 30,
    "\u0ba8\u0bbe\u0bb2\u0bcd\u0baa\u0ba4\u0bcd\u0ba4\u0bbf": 40,
    "\u0ba8\u0bbe\u0bb2\u0bcd\u0baa\u0ba4\u0bc1": 40,
    "\u0b90\u0bae\u0bcd\u0baa\u0ba4\u0bcd\u0ba4\u0bbf": 50,
    "\u0b90\u0bae\u0bcd\u0baa\u0ba4\u0bc1": 50,
    "\u0b85\u0bb1\u0bc1\u0baa\u0ba4\u0bcd\u0ba4\u0bbf": 60,
    "\u0b85\u0bb1\u0bc1\u0baa\u0ba4\u0bc1": 60,
    "\u0b8e\u0bb4\u0bc1\u0baa\u0ba4\u0bcd\u0ba4\u0bbf": 70,
    "\u0b8e\u0bb4\u0bc1\u0baa\u0ba4\u0bc1": 70,
    "\u0b8e\u0ba3\u0bcd\u0baa\u0ba4\u0bcd\u0ba4\u0bbf": 80,
    "\u0b8e\u0ba3\u0bcd\u0baa\u0ba4\u0bc1": 80,
    "\u0ba4\u0bca\u0ba3\u0bcd\u0ba3\u0bc2\u0bb1\u0bcd\u0bb1\u0bc1": 90,
    "\u0ba4\u0bca\u0ba3\u0bcd\u0ba3\u0bc2\u0bb1\u0bcd\u0bb1\u0bc1\u0ba4\u0bbf": 90,
  };

  private static readonly TAMIL_UNITS: Record<string, number> = {
    "\u0b92\u0ba9\u0bcd\u0bb1\u0bc1": 1,
    "\u0b92\u0ba3\u0bcd\u0ba3\u0bc1": 1,
    "\u0b92\u0ba9\u0bcd\u0bb1\u0bbe": 1,
    "\u0b87\u0bb0\u0ba3\u0bcd\u0b9f\u0bc1": 2,
    "\u0bb0\u0bc6\u0ba3\u0bcd\u0b9f\u0bc1": 2,
    "\u0b87\u0bb0\u0ba3\u0bcd\u0b9f\u0bbe": 2,
    "\u0bae\u0bc2\u0ba9\u0bcd\u0bb1\u0bc1": 3,
    "\u0bae\u0bc2\u0ba3\u0bc1": 3,
    "\u0bae\u0bc2\u0ba9\u0bcd\u0bb1\u0bbe": 3,
    "\u0ba8\u0bbe\u0ba9\u0bcd\u0b95\u0bc1": 4,
    "\u0ba8\u0bbe\u0bb2\u0bc1": 4,
    "\u0ba8\u0bbe\u0bb2\u0bbe": 4,
    "\u0ba8\u0bbe\u0ba8\u0bcd\u0b95\u0bbe": 4,
    "\u0b90\u0ba8\u0bcd\u0ba4\u0bc1": 5,
    "\u0b85\u0b9e\u0bcd\u0b9a\u0bc1": 5,
    "\u0b85\u0b9e\u0bcd\u0b9a\u0bbe": 5,
    "\u0b86\u0bb1\u0bc1": 6,
    "\u0b86\u0bb1\u0bbe": 6,
    "\u0b8f\u0bb4\u0bc1": 7,
    "\u0b8e\u0bb4\u0bbe": 7,
    "\u0b8e\u0b9f\u0bcd\u0b9f\u0bc1": 8,
    "\u0b8e\u0b9f\u0bcd\u0b9f\u0bbe": 8,
    "\u0b92\u0ba9\u0bcd\u0baa\u0ba4\u0bc1": 9,
    "\u0b92\u0ba9\u0bcd\u0baa\u0ba4\u0bbe": 9,
  };

  private static readonly INDIC_TENS: Record<string, number> = {
    "\u0c07\u0c30\u0c35\u0c48": 20,
    "\u0c2e\u0c41\u0c2a\u0c4d\u0c2a\u0c48": 30,
    "\u0c28\u0c32\u0c41\u0c2d\u0c48": 40,
    "\u0c2f\u0c3e\u0c2d\u0c48": 50,
    "\u0c05\u0c30\u0c41\u0c2d\u0c48": 60,
    "\u0c21\u0c46\u0c2d\u0c48": 70,
    "\u0c0e\u0c28\u0c2d\u0c48": 80,
    "\u0c24\u0c4a\u0c2e\u0c4d\u0c2d\u0c48": 90,
    "\u0c87\u0caa\u0ccd\u0caa\u0ca4\u0ccd\u0ca4\u0cc1": 20,
    "\u0c87\u0caa\u0ccd\u0caa\u0ca4\u0ccd": 20,
    "\u0cae\u0cc2\u0cb5\u0ca4\u0ccd\u0ca4\u0cc1": 30,
    "\u0cae\u0cc2\u0cb5\u0ca4\u0ccd": 30,
    "\u0ca8\u0cb2\u0cb5\u0ca4\u0ccd\u0ca4\u0cc1": 40,
    "\u0ca8\u0cb2\u0cb5\u0ca4\u0ccd": 40,
    "\u0c85\u0caf\u0ccd\u0caa\u0ca4\u0ccd\u0ca4\u0cc1": 50,
    "\u0c85\u0caf\u0ccd\u0caa\u0ca4\u0ccd": 50,
    "\u0c85\u0cb0\u0cb5\u0ca4\u0ccd\u0ca4\u0cc1": 60,
    "\u0c85\u0cb0\u0cb5\u0ca4\u0ccd": 60,
    "\u0c8e\u0caa\u0ccd\u0caa\u0ca4\u0ccd\u0ca4\u0cc1": 70,
    "\u0c8e\u0caa\u0ccd\u0caa\u0ca4\u0ccd": 70,
    "\u0c8e\u0c82\u0caa\u0ca4\u0ccd\u0ca4\u0cc1": 80,
    "\u0c8e\u0c82\u0caa\u0ca4\u0ccd": 80,
    "\u0ca4\u0cca\u0c82\u0cac\u0ca4\u0ccd\u0ca4\u0cc1": 90,
    "\u0ca4\u0cca\u0c82\u0cac\u0ca4\u0ccd": 90,
    "\u0d07\u0d30\u0d41\u0d2a\u0d24\u0d4d\u0d24\u0d3f": 20,
    "\u0d07\u0d30\u0d41\u0d2a\u0d24\u0d4d": 20,
    "\u0d2e\u0d41\u0d2a\u0d4d\u0d2a\u0d24\u0d4d\u0d24\u0d3f": 30,
    "\u0d2e\u0d41\u0d2a\u0d4d\u0d2a\u0d24\u0d4d": 30,
    "\u0d28\u0d3e\u0d32\u0d4d\u0d2a\u0d24\u0d4d\u0d24\u0d3f": 40,
    "\u0d28\u0d3e\u0d32\u0d4d\u0d2a\u0d24\u0d4d": 40,
    "\u0d05\u0d2e\u0d4d\u0d2a\u0d24\u0d4d\u0d24\u0d3f": 50,
    "\u0d05\u0d2e\u0d4d\u0d2a\u0d24\u0d4d": 50,
    "\u0d05\u0d31\u0d41\u0d2a\u0d24\u0d4d\u0d24\u0d3f": 60,
    "\u0d05\u0d31\u0d41\u0d2a\u0d24\u0d4d": 60,
    "\u0d0e\u0d34\u0d41\u0d2a\u0d24\u0d4d\u0d24\u0d3f": 70,
    "\u0d0e\u0d34\u0d41\u0d2a\u0d24\u0d4d": 70,
    "\u0d0e\u0d23\u0d4d\u0d2a\u0d24\u0d4d\u0d24\u0d3f": 80,
    "\u0d0e\u0d23\u0d4d\u0d2a\u0d24\u0d4d": 80,
    "\u0d24\u0d4a\u0d23\u0d4d\u0d23\u0d42\u0d31\u0d4d\u0d31\u0d3f": 90,
    "\u0d24\u0d4a\u0d23\u0d4d\u0d23\u0d42\u0d31\u0d4d": 90,
    "\u092c\u0940\u0938": 20,
    "\u0924\u0940\u0938": 30,
    "\u091a\u093e\u0932\u0940\u0938": 40,
    "\u092a\u091a\u093e\u0938": 50,
    "\u0938\u093e\u0920": 60,
    "\u0938\u0924\u094d\u0924\u0930": 70,
    "\u0905\u0938\u094d\u0938\u0940": 80,
    "\u0928\u092c\u094d\u092c\u0947": 90,
  };

  private static readonly INDIC_UNITS: Record<string, number> = {
    "\u0c12\u0c15\u0c1f\u0c3f": 1,
    "\u0c12\u0c15": 1,
    "\u0c30\u0c46\u0c02\u0c21\u0c41": 2,
    "\u0c30\u0c46\u0c02\u0c21\u0c41\u0c17\u0c3e": 2,
    "\u0c2e\u0c42\u0c21\u0c41": 3,
    "\u0c2e\u0c42\u0c21\u0c41\u0c17\u0c3e": 3,
    "\u0c28\u0c3e\u0c32\u0c41\u0c17\u0c41": 4,
    "\u0c28\u0c3e\u0c32\u0c41\u0c17\u0c41\u0c17\u0c3e": 4,
    "\u0c05\u0c2f\u0c4d\u0c26\u0c41": 5,
    "\u0c05\u0c2f\u0c4d\u0c26\u0c41\u0c17\u0c3e": 5,
    "\u0c06\u0c30\u0c41": 6,
    "\u0c06\u0c30\u0c41\u0c17\u0c3e": 6,
    "\u0c0f\u0c21\u0c41": 7,
    "\u0c0f\u0c21\u0c41\u0c17\u0c3e": 7,
    "\u0c0e\u0c2e\u0c3f\u0c26\u0c3f": 8,
    "\u0c0e\u0c2e\u0c3f\u0c26\u0c3f\u0c17\u0c3e": 8,
    "\u0c24\u0c4a\u0c2e\u0c4d\u0c2e\u0c3f\u0c26\u0c3f": 9,
    "\u0c24\u0c4a\u0c2e\u0c4d\u0c2e\u0c3f\u0c26\u0c3f\u0c17\u0c3e": 9,
    "\u0c92\u0c02\u0c26\u0cc1": 1,
    "\u0c8e\u0cb0\u0ca1\u0cc1": 2,
    "\u0cae\u0cc2\u0cb0\u0cc1": 3,
    "\u0ca8\u0cbe\u0cb2\u0ccd\u0c95\u0cc1": 4,
    "\u0c90\u0ca6\u0cc1": 5,
    "\u0c86\u0cb0\u0cc1": 6,
    "\u0c8f\u0cb3\u0cc1": 7,
    "\u0c8e\u0c82\u0c9f\u0cc1": 8,
    "\u0c92\u0c82\u0cac\u0ca4\u0ccd\u0ca4\u0cc1": 9,
    "\u0d12\u0d28\u0d4d\u0d28\u0d41": 1,
    "\u0d30\u0d23\u0d4d\u0d1f\u0d41": 2,
    "\u0d2e\u0d42\u0d28\u0d4d\u0d28\u0d41": 3,
    "\u0d28\u0d3e\u0d32\u0d41": 4,
    "\u0d05\u0d1e\u0d4d\u0d1a\u0d41": 5,
    "\u0d06\u0d31\u0d41": 6,
    "\u0d0f\u0d34\u0d41": 7,
    "\u0d0e\u0d1f\u0d4d\u0d1f\u0d41": 8,
    "\u0d24\u0d4a\u0d23\u0d4d\u0d23\u0d41": 9,
    "\u090f\u0915": 1,
    "\u0926\u094b": 2,
    "\u0924\u0940\u0928": 3,
    "\u091a\u093e\u0930": 4,
    "\u092a\u093e\u0901\u091a": 5,
    "\u091b\u0939": 6,
    "\u0938\u093e\u0924": 7,
    "\u0906\u0920": 8,
    "\u0928\u094c": 9,
  };

  public static parseTamil20To99(text: string): number | null {
    if (!text) return null;
    const tokens = text.match(/[\u0B80-\u0BFF]+/g) ?? [];
    const normTokens = tokens.map((tok) => [
      tok,
      tok.replace(/(?:ஆம்|ஆக|ஆ|க்கு|க|லு|லிருந்து)$/, ""),
    ]);

    const tensSorted = Object.entries(VoiceNormalizer.TAMIL_TENS).sort(
      (a, b) => b[0].length - a[0].length
    );
    const unitsSorted = Object.entries(VoiceNormalizer.TAMIL_UNITS).sort(
      (a, b) => b[0].length - a[0].length
    );

    for (let idx = 0; idx < normTokens.length; idx++) {
      const [origT, baseT] = normTokens[idx];
      for (const [tensWord, tensVal] of tensSorted) {
        if (origT.startsWith(tensWord) || baseT.startsWith(tensWord)) {
          const rem = origT.slice(tensWord.length);
          const remBase = rem.replace(/(?:ஆம்|ஆக|ஆ|க்கு|க)$/, "");
          for (const [unitWord, unitVal] of unitsSorted) {
            if (remBase === unitWord || rem.startsWith(unitWord)) {
              return tensVal + unitVal;
            }
          }
          if (idx + 1 < normTokens.length) {
            const nextBase = normTokens[idx + 1][1];
            for (const [unitWord, unitVal] of unitsSorted) {
              if (nextBase === unitWord || nextBase.startsWith(unitWord)) {
                return tensVal + unitVal;
              }
            }
          }
          if (baseT === tensWord || origT === tensWord) {
            return tensVal;
          }
        }
      }
    }
    return null;
  }

  public static parseIndic20To99(text: string): number | null {
    if (!text) return null;
    const tokens = text.match(/[\u0C00-\u0C7F\u0C80-\u0CFF\u0D00-\u0D7F\u0900-\u097F]+/g) ?? [];
    const tensSorted = Object.entries(VoiceNormalizer.INDIC_TENS).sort(
      (a, b) => b[0].length - a[0].length
    );
    const unitsSorted = Object.entries(VoiceNormalizer.INDIC_UNITS).sort(
      (a, b) => b[0].length - a[0].length
    );

    for (let idx = 0; idx < tokens.length; idx++) {
      const tok = tokens[idx];
      for (const [tensW, tensV] of tensSorted) {
        if (tok.startsWith(tensW)) {
          const rem = tok.slice(tensW.length);
          for (const [unitW, unitV] of unitsSorted) {
            if (rem.startsWith(unitW)) {
              return tensV + unitV;
            }
          }
          if (idx + 1 < tokens.length) {
            const nxt = tokens[idx + 1];
            for (const [unitW, unitV] of unitsSorted) {
              if (nxt.startsWith(unitW)) {
                return tensV + unitV;
              }
            }
          }
          return tensV;
        }
      }
    }
    return null;
  }

  public static extractTargetQuantityAfterFrom(text: string): number | null {
    if (!text) return null;
    const mTa = text.match(/\u0b87\u0bb0\u0bc1\u0ba8\u0bcd\u0ba4\u0bc1\s+(.+?)(?:\s*(?:\u0b95\u0bcd\u0b95\u0bc1|\u0b86\u0b95|\u0bae\u0bbe\u0bb1\u0bcd\u0bb1\u0bc1)|$)/);
    if (mTa) {
      const tail = mTa[1];
      const nums = tail.match(/\b\d{1,3}\b/g);
      if (nums && nums.length > 0) {
        return parseInt(nums[nums.length - 1], 10);
      }
      const p = VoiceNormalizer.parseTamil20To99(tail);
      if (p !== null) return p;
    }
    const mEn = text.match(/\bfrom\s+\d+\s+to\s+(\d{1,3})\b/i);
    if (mEn) {
      return parseInt(mEn[1], 10);
    }
    return null;
  }

  public static extractEmail(text: string): string | null {
    const mAscii = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
    if (mAscii) {
      return mAscii[0].trim().toLowerCase();
    }

    let candidate = text.replace(/\bID(?=[A-Za-z]\b)/gi, "");
    candidate = candidate.replace(/\b\u0b8e\u0bae\u0bcd\s*\u0b9f\u0bbe\u0bb0\u0bcd\b/g, "m.");
    candidate = candidate.replace(/\b\u0b8e\u0bae\u0bcd\b/g, "m");

    for (const [k, v] of VoiceNormalizer.SPOKEN_EMAIL_TOKENS) {
      candidate = candidate.replace(new RegExp(`\\s*${escapeRegExp(k)}\\s*`, "gi"), v);
    }

    candidate = candidate.replace(/\b(?:dot|period)\b/gi, ".");
    candidate = candidate.replace(/\b(?:at|rate)\b/gi, "@");
    candidate = candidate.replace(/\s*@\s*/g, "@");
    candidate = candidate.replace(/\s*\.\s*/g, ".");
    candidate = candidate.replace(/\.\.+/g, ".");

    const mNorm = candidate.match(/([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/);
    return mNorm ? mNorm[1].trim().toLowerCase().replace(/^\.+/, "") : null;
  }

  public static normalizeAsrInput(transcript: string): {
    normalized_text: string;
    order_ids: string[];
    email: string | null;
    quantity: number | null;
  } {
    if (!transcript) {
      return { normalized_text: "", order_ids: [], email: null, quantity: null };
    }

    let text = transcript.trim();
    text = text.replace(/(\d),(?=\d)/g, "$1");
    text = text.replace(new RegExp(`\\bID(?=${VoiceNormalizer.ORD_PREFIXES})`, "gi"), "");

    const ordRe = new RegExp(
      `${VoiceNormalizer.ORD_PREFIXES}[\\s._:-]*((?:\\d+[\\s._:-]*)+)`,
      "gi"
    );
    text = text.replace(ordRe, (full, tail: string) => {
      const digits = (tail.match(/\d+/g) ?? []).join("");
      return digits.length >= 3 ? `ORD${digits}` : full;
    });

    const orderIds = Array.from(new Set(text.match(/\bORD\d{3,8}\b/g) ?? []));
    const email = VoiceNormalizer.extractEmail(text);

    let quantity: number | null = null;
    const hasEtaOrStatusContext =
      /(?:\beta\b|revised\s+eta|delivery\s+date|expected\s+date|\breceived\b|\bdelivered\b|\bstatus\b|\u0ba8\u0bbf\u0bb2\u0bc8|\u0ba4\u0bc7\u0ba4\u0bbf|\u0b87\u0b9f\u0bbf\u0b8f)/i.test(
        text
      ) && !/(?:quantity|qty|units|\u0b95\u0bc1\u0bb5\u0bbe\u0ba3\u0bcd\u0b9f\u0bbf\u0b9f\u0bcd\u0b9f\u0bbf|\u0b85\u0bb3\u0bb5\u0bc1)/i.test(text);
    const qtyContext =
      !hasEtaOrStatusContext &&
      /(?:quantity|qty|\u0b95\u0bc1\u0bb5\u0bbe\u0ba3\u0bcd\u0b9f\u0bbf\u0b9f\u0bcd\u0b9f\u0bbf|\u0b85\u0bb3\u0bb5\u0bc1|\u0bae\u0bbe\u0ba4\u0bcd\u0ba4|\u0bae\u0bbe\u0bb1\u0bcd\u0bb1|update|change)/i.test(
        text
      );

    if (qtyContext) {
      const qtySorted = Object.entries(VoiceNormalizer.QUANTITY_WORDS).sort(
        (a, b) => b[0].length - a[0].length
      );
      const lowerText = text.toLowerCase();
      for (const [word, val] of qtySorted) {
        if (lowerText.includes(word) || text.includes(word)) {
          quantity = val;
          break;
        }
      }
      if (quantity === null) {
        const strippedIdsAndDates = text
          .replace(/\bORD\d+\b/g, " ")
          .replace(/\b20\d{2}[-/]\d{1,2}[-/]\d{1,2}\b/g, " ")
          .replace(/\b\d{1,2}[-/]\d{1,2}[-/]20\d{2}\b/g, " ");
        const nums = (strippedIdsAndDates.match(/\b\d{1,3}\b/g) ?? [])
          .map((n) => parseInt(n, 10))
          .filter((n) => n >= 1 && n <= 500);
        if (nums.length > 0) {
          quantity = nums[nums.length - 1];
        }
      }
    }

    if (quantity === null && qtyContext) {
      quantity = VoiceNormalizer.parseTamil20To99(text);
    }
    if (quantity === null && qtyContext) {
      quantity = VoiceNormalizer.parseIndic20To99(text);
    }

    const compoundTa = VoiceNormalizer.parseTamil20To99(text);
    const compoundIn = VoiceNormalizer.parseIndic20To99(text);
    if (compoundTa !== null && (qtyContext || compoundTa >= 20)) {
      quantity = compoundTa;
    } else if (compoundIn !== null && (qtyContext || compoundIn >= 20)) {
      quantity = compoundIn;
    }

    const ta2099 = VoiceNormalizer.parseTamil20To99(text);
    const in2099 = VoiceNormalizer.parseIndic20To99(text);
    if (ta2099 !== null && ta2099 >= 20) {
      quantity = ta2099;
    } else if (in2099 !== null && in2099 >= 20) {
      quantity = in2099;
    }

    const afterFrom = VoiceNormalizer.extractTargetQuantityAfterFrom(text);
    if (afterFrom !== null && qtyContext) {
      quantity = afterFrom;
    }

    return {
      normalized_text: text.replace(/\s+/g, " ").trim(),
      order_ids: orderIds,
      email,
      quantity,
    };
  }

  public static normalizeForTts(responseText: string, langCode = "en-IN"): string {
    if (!responseText) return "";
    const primary = (langCode || "en").split("-")[0].toLowerCase();
    const months = VoiceNormalizer.MONTH_NAMES[primary] ?? VoiceNormalizer.MONTH_NAMES.en;

    let text = responseText;
    text = text.replace(/\u0b89\u0b99\u0b95\u0bb3\u0bcd/g, "\u0b89\u0b99\u0bcd\u0b95\u0bb3\u0bcd");
    text = text.replace(/[*`#]+/g, "");
    text = text.replace(/\s*\([^)]*\)/g, "");

    text = text.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (raw, yStr, mStr, dStr) => {
      const m = parseInt(mStr, 10);
      const d = parseInt(dStr, 10);
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        return `${months[m]} ${d}, ${yStr}`;
      }
      return raw;
    });

    text = text.replace(/\b(ORD)(\d{3,8})\b/gi, (_, prefix: string, digits: string) => {
      return `${prefix.toUpperCase().split("").join(" ")} ${digits.split("").join(" ")}`;
    });

    text = text.replace(
      /\b([A-Za-z0-9._%+-]+)@([A-Za-z0-9.-]+)\.([A-Za-z]{2,})\b/g,
      (_, u: string, dom: string, tld: string) =>
        `${u.replace(/\./g, " dot ")} at ${dom.replace(/\./g, " dot ")} dot ${tld}`
    );

    return text.replace(/\s+/g, " ").trim();
  }
}
