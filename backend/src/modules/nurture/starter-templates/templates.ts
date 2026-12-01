export const genericRetail = {
  segments: [
    {
      slug: "vip",
      label: "VIP Customer",
      description: "High-value repeat buyer who spends a lot or buys frequently.",
      sortOrder: 1
    },
    {
      slug: "new_customer",
      label: "New Customer",
      description: "First-time buyer who made a purchase recently.",
      sortOrder: 2
    },
    {
      slug: "prospect",
      label: "Prospect",
      description: "Inquiring about products or prices but hasn't purchased yet.",
      sortOrder: 3
    },
    {
      slug: "inactive",
      label: "Inactive/Churn Risk",
      description: "Past purchaser who hasn't engaged in a long time.",
      sortOrder: 4
    }
  ],
  intents: [
    {
      slug: "pricing_inquiry",
      label: "Pricing Inquiry",
      description: "Asking about cost, pricing tiers, discounts, or quotes.",
      sortOrder: 1
    },
    {
      slug: "product_details",
      label: "Product Details",
      description: "Asking about features, specifications, materials, or sizes.",
      sortOrder: 2
    },
    {
      slug: "catalog_request",
      label: "Catalog Request",
      description: "Asking to see catalog, product list, or pictures.",
      sortOrder: 3
    },
    {
      slug: "store_location",
      label: "Store Hours & Location",
      description: "Asking where the shop/store is, when it opens, or phone/visit info.",
      sortOrder: 4
    },
    {
      slug: "purchase_intent",
      label: "Ready to Buy",
      description: "Indicating clear desire to purchase, asking how to pay or order.",
      sortOrder: 5
    }
  ],
  statuses: [
    {
      slug: "new_lead",
      label: "New Lead",
      description: "Just started conversation.",
      isTerminal: false,
      sortOrder: 1
    },
    {
      slug: "waiting_customer",
      label: "Waiting on Customer",
      description: "AI or agent asked a question, waiting for response.",
      isTerminal: false,
      sortOrder: 2
    },
    {
      slug: "waiting_agent",
      label: "Waiting on Agent / Human",
      description: "Needs human attention, custom pricing, or manual handoff.",
      isTerminal: false,
      sortOrder: 3
    },
    {
      slug: "nurturing",
      label: "Nurturing / Warm",
      description: "Engaged and receives periodic automated check-ins.",
      isTerminal: false,
      sortOrder: 4
    },
    {
      slug: "dead_cold",
      label: "Dead / Cold Lead",
      description: "Lead has opted out, became unresponsive after multiple touches, or is disqualified.",
      isTerminal: true,
      sortOrder: 5
    }
  ]
};

export const genericB2b = {
  segments: [
    {
      slug: "enterprise",
      label: "Enterprise Business",
      description: "Large scale companies or organizations with custom high volume needs.",
      sortOrder: 1
    },
    {
      slug: "mid_market",
      label: "Mid-Market",
      description: "Medium sized businesses looking for scalable software or regular supplies.",
      sortOrder: 2
    },
    {
      slug: "smb",
      label: "Small & Medium Business (SMB)",
      description: "Small shops, single proprietors, or local businesses.",
      sortOrder: 3
    }
  ],
  intents: [
    {
      slug: "demo_request",
      label: "Demo Request",
      description: "Asking for a live product demonstration, walkthrough, or trial access.",
      sortOrder: 1
    },
    {
      slug: "pricing_request",
      label: "RFP & Pricing Quote",
      description: "Asking for commercial proposal, volume discount, or custom pricing sheet.",
      sortOrder: 2
    },
    {
      slug: "feature_inquiry",
      label: "Feature & Integration",
      description: "Asking about integrations, security features, API compatibility, or custom features.",
      sortOrder: 3
    },
    {
      slug: "meeting_schedule",
      label: "Meeting Scheduling",
      description: "Trying to book a sales call, consultation, or technical discovery chat.",
      sortOrder: 4
    }
  ],
  statuses: [
    {
      slug: "new_prospect",
      label: "New Prospect",
      description: "Initial inbound contact.",
      isTerminal: false,
      sortOrder: 1
    },
    {
      slug: "nurturing_active",
      label: "Active Nurture",
      description: "AI agent periodically shares case studies, pricing answers, or product updates.",
      isTerminal: false,
      sortOrder: 2
    },
    {
      slug: "dq",
      label: "Disqualified / Dead",
      description: "Not matching company profile, no budget, or unresponsive.",
      isTerminal: true,
      sortOrder: 3
    }
  ]
};
