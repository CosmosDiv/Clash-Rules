/* P3_GROUP_CONFIG_BEGIN */
const P3_GROUP_CONFIG = Object.freeze(
{
  "chainLandings": [],
  "chainPaths": [],
  "crossBusinessFallbacks": {
    "AI": [
      "Proxy"
    ],
    "Apple": [
      "Proxy"
    ],
    "Crypto": [
      "Proxy"
    ],
    "Dev": [
      "Proxy"
    ],
    "Games": [
      "Proxy"
    ],
    "Google": [
      "Proxy"
    ],
    "Microsoft": [
      "Proxy"
    ],
    "PayPal": [
      "Proxy"
    ],
    "SIM Service": [
      "Proxy"
    ],
    "Social": [
      "Proxy"
    ],
    "Streaming": [
      "Proxy"
    ],
    "YouTube": [
      "Proxy"
    ]
  },
  "frontNodes": [],
  "frontSourceIds": [],
  "groups": [
    "Proxy",
    "AI",
    "Dev",
    "Social",
    "YouTube",
    "Streaming",
    "Google",
    "Microsoft",
    "Crypto",
    "PayPal",
    "Games",
    "Apple",
    "SIM Service",
    "Front",
    "Chain"
  ],
  "maxStaleSourceMs": 86400000,
  "nodeOverrides": {},
  "ordering": {
    "region": [
      "US",
      "JP",
      "TW",
      "SG",
      "HK",
      "KR",
      "CA",
      "AU",
      "UK",
      "EU",
      "Unknown"
    ],
    "source": [
      "mock-airport-a",
      "mock-airport-b",
      "mock-front",
      "mock-home"
    ]
  },
  "revision": "p4-ui-demo",
  "rules": [
    {
      "groups": [
        "Proxy"
      ],
      "id": "default-proxy",
      "op": "default",
      "scope": "default",
      "selector": {
        "attributesNone": [
          "Egress"
        ],
        "quality": [
          "Trust",
          "Normal",
          "Unrated",
          "UNTESTED"
        ]
      }
    },
    {
      "groups": [
        "Dev"
      ],
      "id": "default-dev",
      "op": "default",
      "scope": "default",
      "selector": {
        "attributesNone": [
          "Egress"
        ],
        "quality": [
          "Trust",
          "Normal",
          "Unrated",
          "UNTESTED"
        ],
        "region": [
          "US",
          "JP",
          "TW",
          "SG",
          "HK"
        ]
      }
    },
    {
      "groups": [
        "Social"
      ],
      "id": "default-social",
      "op": "default",
      "scope": "default",
      "selector": {
        "attributesNone": [
          "Egress"
        ],
        "quality": [
          "Trust",
          "Normal",
          "Unrated",
          "UNTESTED"
        ],
        "region": [
          "US",
          "SG",
          "TW",
          "HK",
          "JP"
        ]
      }
    },
    {
      "groups": [
        "Streaming"
      ],
      "id": "default-streaming",
      "op": "default",
      "scope": "default",
      "selector": {
        "attributesNone": [
          "Egress"
        ],
        "quality": [
          "Trust",
          "Normal",
          "Unrated",
          "UNTESTED"
        ],
        "region": [
          "SG",
          "TW",
          "HK",
          "JP",
          "US"
        ]
      }
    },
    {
      "groups": [
        "Google"
      ],
      "id": "default-google",
      "op": "default",
      "scope": "default",
      "selector": {
        "attributesNone": [
          "Egress"
        ],
        "quality": [
          "Trust",
          "Normal",
          "Unrated",
          "UNTESTED"
        ],
        "region": [
          "US",
          "JP",
          "TW",
          "SG",
          "HK"
        ]
      }
    },
    {
      "groups": [
        "Microsoft"
      ],
      "id": "default-microsoft",
      "op": "default",
      "scope": "default",
      "selector": {
        "attributesNone": [
          "Egress"
        ],
        "quality": [
          "Trust",
          "Normal",
          "Unrated",
          "UNTESTED"
        ],
        "region": [
          "US",
          "JP",
          "TW",
          "SG",
          "HK"
        ]
      }
    },
    {
      "groups": [
        "Games"
      ],
      "id": "default-games",
      "op": "default",
      "scope": "default",
      "selector": {
        "attributesNone": [
          "Egress"
        ],
        "quality": [
          "Trust",
          "Normal",
          "Unrated",
          "UNTESTED"
        ],
        "region": [
          "HK",
          "TW",
          "JP",
          "SG",
          "US"
        ]
      }
    },
    {
      "groups": [
        "Apple"
      ],
      "id": "default-apple",
      "op": "default",
      "scope": "default",
      "selector": {
        "attributesNone": [
          "Egress"
        ],
        "quality": [
          "Trust",
          "Normal",
          "Unrated",
          "UNTESTED"
        ],
        "region": [
          "US",
          "JP",
          "TW",
          "SG",
          "HK"
        ]
      }
    },
    {
      "groups": [
        "AI"
      ],
      "id": "default-ai-sensitive",
      "op": "default",
      "scope": "default",
      "selector": {
        "attributesNone": [
          "Egress"
        ],
        "quality": [
          "Trust",
          "Normal"
        ],
        "region": [
          "US",
          "JP",
          "TW",
          "SG"
        ]
      }
    },
    {
      "groups": [
        "AI"
      ],
      "id": "default-ai-egress",
      "op": "default",
      "scope": "default",
      "selector": {
        "attributesAny": [
          "Egress"
        ],
        "region": [
          "US"
        ]
      }
    },
    {
      "groups": [
        "SIM Service"
      ],
      "id": "default-sim-us",
      "op": "default",
      "scope": "default",
      "selector": {
        "attributesNone": [
          "Egress"
        ],
        "quality": [
          "Trust",
          "Normal",
          "Unrated"
        ],
        "region": [
          "US"
        ]
      }
    },
    {
      "groups": [
        "Crypto"
      ],
      "id": "default-crypto",
      "op": "default",
      "scope": "default",
      "selector": {
        "attributesNone": [
          "Egress"
        ],
        "quality": [
          "Trust",
          "Normal"
        ],
        "region": [
          "SG",
          "TW",
          "JP",
          "HK",
          "US"
        ]
      }
    },
    {
      "groups": [
        "PayPal"
      ],
      "id": "default-paypal",
      "op": "default",
      "scope": "default",
      "selector": {
        "attributesNone": [
          "Egress"
        ],
        "quality": [
          "Trust",
          "Normal"
        ],
        "region": [
          "US",
          "CA",
          "SG",
          "JP"
        ]
      }
    },
    {
      "groups": [
        "YouTube"
      ],
      "id": "default-youtube-bulk",
      "op": "default",
      "scope": "default",
      "selector": {
        "attributesAll": [
          "Bulk"
        ],
        "attributesNone": [
          "Egress"
        ],
        "quality": [
          "Trust",
          "Normal"
        ]
      }
    }
  ],
  "schemaVersion": "p3-group-config/v1",
  "sourceOverrides": {}
}
);
export default P3_GROUP_CONFIG;
/* P3_GROUP_CONFIG_END */
