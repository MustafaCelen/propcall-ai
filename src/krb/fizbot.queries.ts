// Fizbot GraphQL sorgu metinleri — danışmanın kendi hesabıyla yapılan HAR kaydından BİREBİR alındı
// (docs/FIZBOT_ADAPTOR_NOTLARI.md). Fizbot şemayı değiştirirse burası güncellenir; motor etkilenmez.
// Üretildi: scratchpad/gen_queries.py. Elle düzenleme: yalnızca yorum satırları.

export const FIZBOT_APP_HEADERS: Record<string, string> = {"x-app-platform": "web", "x-app-version": ""};

export const FIZBOT_QUERIES = {
  RETRIEVE_ONE_TIME_PASSWORD: `mutation RETRIEVE_ONE_TIME_PASSWORD($cell_phone: String!, $channel: PasswordChannel = SMS) {
  forgotPasswordOTP(input: {cell_phone: $cell_phone, channel: $channel}) {
    status
    message
    __typename
  }
}
`,
  LOGIN_MUTATION: `mutation LOGIN_MUTATION($cell_phone: String!, $password: String!) {
  login(input: {username: $cell_phone, password: $password}) {
    token_type
    access_token
    refresh_token
    expires_in
    user {
      id
      first_name
      last_name
      full_name
      email
      cell_phone
      national_cell_phone
      country_code
      avatar
      avatarThumb
      email_verified_at
      created_at
      updated_at
      welcome_message
      login_fizbot_office
      devices {
        id
        __typename
      }
      offices {
        id
        __typename
      }
      expertiseAreas {
        id
        __typename
      }
      roles {
        ...userRoleFields
        __typename
      }
      __typename
    }
    __typename
  }
}

fragment userRoleFields on Role {
  id
  title
  __typename
}
`,
  CURRENT_USER_QUERY: `query CURRENT_USER_QUERY {
  me {
    id
    first_name
    last_name
    full_name
    email
    cell_phone
    national_cell_phone
    country_code
    avatar
    avatarThumb
    email_verified_at
    created_at
    updated_at
    login_fizbot_office
    login_fizbot_agent
    role_name
    integrations
    subscriptions {
      id
      external_subscription_id
      external_plan_id
      plan_quantity
      consumption_quantity
      active
      valid
      created_at
      next_billing_at
      ends_at
      user_subscription_addons {
        external_name
        quantity
        __typename
      }
      __typename
    }
    consents {
      id
      title
      content
      route
      country_code
      is_required
      published_at
      created_at
      created_at_tz
      updated_at
      updated_at_tz
      __typename
    }
    settings {
      ...userSettingsFields
      __typename
    }
    offices {
      ...userOfficesFields
      __typename
    }
    roles {
      ...userRoleFieldsCurrentUser
      __typename
    }
    expertiseAreas {
      id
      geom_center
      __typename
    }
    permissions {
      id
      title
      __typename
    }
    __typename
  }
}

fragment userSettingsFields on UserSetting {
  id
  language {
    id
    key
    value
    description
    __typename
  }
  timezone {
    id
    key
    value
    description
    __typename
  }
  currency {
    id
    key
    value
    description
    __typename
  }
  presentationColor {
    id
    key
    value
    description
    __typename
  }
  default_sources {
    source_id
    __typename
  }
  facebook_profile
  instagram_profile
  linkedin_profile
  website
  bio_title
  bio
  vat_number
  license_type
  license_number
  job_title
  presentation_cover_message
  __typename
}

fragment userOfficesFields on Office {
  id
  name
  image
  imageThumb
  sold_listings_consent
  brand {
    id
    name
    country_id
    franchise {
      name
      __typename
    }
    __typename
  }
  lat
  lng
  commission_rate
  office_group {
    id
    name
    __typename
  }
  __typename
}

fragment userRoleFieldsCurrentUser on Role {
  id
  title
  permissions {
    id
    title
    __typename
  }
  __typename
}
`,
  LISTING_DISCOVERY_SEARCH: `query LISTING_DISCOVERY_SEARCH($page: Int!, $first: Int!, $pagination: ListingDiscoveryPaginationType, $filter: ListingDiscoveryFilterInput) {
  listingDiscoverySearch(
    page: $page
    first: $first
    pagination: $pagination
    filter: $filter
  ) {
    edges {
      node {
        id
        latitude
        longitude
        tenure {
          id
          __typename
        }
        ownership
        __typename
      }
      __typename
    }
    __typename
  }
}
`,
  GET_LISTING_DETAIL_QUICK_VIEW: `query GET_LISTING_DETAIL_QUICK_VIEW($listingIds: [Int!]) {
  listingDiscoverySearch(filter: {listing_ids: $listingIds}) {
    currency {
      id
      key
      value
      description
      __typename
    }
    edges {
      node {
        price_change_percentage
        pricing_ratio_percentage
        pricing_ratio
        m2_price_converted
        similars_position
        return_monthly_inc_capt
        cnt_similars_fresh
        cnt_similars_tired
        days_on_market
        tenure {
          id
          __typename
        }
        id
        area
        type {
          id
          value
          __typename
        }
        floor
        follow {
          created_at
          __typename
        }
        ownership
        my_calls {
          id
          __typename
        }
        images {
          url
          __typename
        }
        price_converted
        unpublished_at
        source {
          id
          value
          __typename
        }
        county
        district
        room
        livingroom
        latitude
        longitude
        meta {
          id
          url
          title
          description
          __typename
        }
        users {
          first_name
          offices {
            name
            __typename
          }
          __typename
        }
        __typename
      }
      __typename
    }
    pageInfo {
      ... on ListingDiscoverySimplePagination {
        from
        to
        per_page
        current_page
        has_more_pages
        __typename
      }
      __typename
    }
    __typename
  }
}
`,
  VIEW_LISTING_DETAIL: `query VIEW_LISTING_DETAIL($id: ID!, $withListingAnalytics: Boolean!, $withListingUser: Boolean!, $withListingImages: Boolean!, $withListingMeta: Boolean!, $withListingTags: Boolean!, $withListingDuplicates: Boolean!, $withListingMapUrl: Boolean! = false, $withListingDuplicatesList: Boolean! = false, $withSimilarsExpired: Boolean! = false, $withSimilarsFresh: Boolean! = false, $withSimilarsTired: Boolean! = false, $withReturnOfInvestment: Boolean! = false, $withTransaction: Boolean! = false, $duplicatesFirst: Int = 20, $duplicatesPage: Int = 1) {
  listing(id: $id) {
    ...listingFields
    __typename
  }
}

fragment listingSimilarFields on Listing {
  id
  tenure_id
  tenure
  type
  type_id
  category_id
  category
  is_transfer
  price_transfer
  type_group_id
  type_group
  contact_type_id
  contact_type
  price
  price_currency
  price_currency_symbol
  price_currency_id
  area
  net_area
  gross_area
  plot_area
  misc_area
  area_symbol
  room_count
  living_room_count
  floor
  total_floor
  bathroom_count
  age
  source
  construction_year
  source_id
  source_listing_no
  latitude
  longitude
  published_at
  unpublished_at
  status
  county
  district
  ownership
  listingMeta {
    id
    url
    __typename
  }
  listingImages(first: 1) {
    data {
      ...listingImageFields
      __typename
    }
    __typename
  }
  analytics {
    id
    listing_id
    first_price
    m2_price
    price_currency
    price_currency_symbol
    days_on_market
    similars_position
    return_monthly_inc_capt
    __typename
  }
  __typename
}

fragment listingFields on Listing {
  id
  tenure_id
  tenure
  type
  type_id
  category_id
  category
  is_transfer
  price_transfer
  type_group_id
  type_group
  contact_type_id
  contact_type
  price
  price_currency
  price_currency_symbol
  price_currency_id
  area
  net_area
  gross_area
  plot_area
  misc_area
  area_symbol
  room_count
  living_room_count
  floor
  total_floor
  bathroom_count
  age
  source
  construction_year
  source_id
  source_listing_no
  myCalls {
    id
    __typename
  }
  transactions {
    id
    closed_at
    price
    price_currency
    price_currency_symbol
    __typename
  }
  users {
    full_name
    cell_phone
    country_code
    offices {
      name
      __typename
    }
    __typename
  }
  latitude
  longitude
  published_at
  unpublished_at
  contact_type
  status
  county
  district
  not_interested_at
  followed_at
  ownership
  myNotes {
    id
    note
    __typename
  }
  myReminders {
    id
    remind_at
    __typename
  }
  duplicatesPaginated(first: $duplicatesFirst, page: $duplicatesPage) @include(if: $withListingDuplicatesList) {
    data {
      id
      listingImages(first: 1) @include(if: $withListingImages) {
        data {
          ...listingImageFields
          __typename
        }
        __typename
      }
      __typename
    }
    paginatorInfo {
      count
      currentPage
      firstItem
      lastItem
      perPage
      total
      hasMorePages
      lastPage
      __typename
    }
    __typename
  }
  duplicatesPaginated(first: $duplicatesFirst, page: $duplicatesPage) @include(if: $withListingDuplicates) {
    data {
      id
      source
      contact_type
      price
      price_currency
      price_currency_symbol
      gross_area
      net_area
      area_symbol
      county
      district
      type
      ownership
      age
      tenure
      floor
      room_count
      living_room_count
      construction_year
      bathroom_count
      analytics @include(if: $withListingAnalytics) {
        ...listingAnalyticFields
        __typename
      }
      listingMeta @include(if: $withListingMeta) {
        id
        url
        __typename
      }
      listingImages(first: 1) @include(if: $withListingImages) {
        data {
          ...listingImageFields
          __typename
        }
        paginatorInfo {
          count
          __typename
        }
        __typename
      }
      __typename
    }
    paginatorInfo {
      count
      currentPage
      firstItem
      lastItem
      perPage
      total
      hasMorePages
      lastPage
      __typename
    }
    __typename
  }
  analytics @include(if: $withListingAnalytics) {
    ...listingAnalyticFields
    __typename
  }
  users @include(if: $withListingUser) {
    ...userFields
    __typename
  }
  tags @include(if: $withListingTags) {
    ...listingTagFields
    __typename
  }
  listingImages @include(if: $withListingImages) {
    data {
      ...listingImageFields
      __typename
    }
    paginatorInfo {
      count
      __typename
    }
    __typename
  }
  listingMeta @include(if: $withListingMeta) {
    ...listingMetaFields
    __typename
  }
  __typename
}

fragment userFields on User {
  id
  first_name
  last_name
  full_name
  email
  cell_phone
  national_cell_phone
  avatar
  buyers {
    id
    full_name
    first_name
    last_name
    country_code
    cell_phone
    __typename
  }
  offices {
    id
    __typename
  }
  __typename
}

fragment listingTagFields on Tag {
  key
  value
  __typename
}

fragment listingImageFields on ListingImage {
  id
  url
  __typename
}

fragment listingMetaFields on ListingMeta {
  id
  url
  title
  description
  address
  tenure
  type
  contact_type
  map_url @include(if: $withListingMapUrl)
  __typename
}

fragment listingAnalyticFields on ListingAnalytic {
  id
  listing_id
  first_price
  m2_price
  price_currency
  price_currency_symbol
  days_on_market
  similars_position
  cnt_similars_transaction
  return_monthly_inc_capt
  suggested_monthly_price_income_capt
  suggested_yearly_price_income_capt
  yield_inc_capt
  price_change_count
  price_change_rate
  price_change_amount
  price_change_detail {
    old_value
    new_value
    price_currency
    price_currency_symbol
    created_at
    __typename
  }
  pricing_ratio
  avg_suggested_m2_price
  avg_suggested_m2_price_min
  avg_suggested_m2_price_max
  avg_m2_price_fresh
  avg_m2_price_tired
  avg_m2_price_expired
  avg_m2_price_transaction
  avg_price_fresh
  avg_price_expired
  avg_price_transaction
  avg_price_tired
  avg_similars_dom_fresh
  avg_similars_dom_tired
  avg_similars_dom_expired
  avg_similars_dom_transaction
  cnt_similars_fresh
  cnt_similars_tired
  cnt_similars_expired
  avg_suggested_price
  avg_suggested_price_min
  avg_suggested_price_max
  location_m2_price
  location_price
  created_at
  similars_detail_fresh @include(if: $withSimilarsFresh) {
    ...listingSimilarFields
    __typename
  }
  similars_detail_tired @include(if: $withSimilarsTired) {
    ...listingSimilarFields
    __typename
  }
  similars_detail_expired @include(if: $withSimilarsExpired) {
    ...listingSimilarFields
    __typename
  }
  similars_detail_inc_capt @include(if: $withReturnOfInvestment) {
    ...listingSimilarFields
    __typename
  }
  similars_detail_transaction @include(if: $withTransaction) {
    ...soldListing
    __typename
  }
  __typename
}

fragment soldListing on PublicSoldListing {
  id
  price
  converted_price
  price_currency_id
  price_currency
  price_currency_symbol
  m2_price
  closed_by
  discount_percentage
  listing {
    ...soldListingInfo
    __typename
  }
  closing_days
  closed_at
  created_at
  created_at_tz
  updated_at
  updated_at_tz
  office {
    id
    name
    __typename
  }
  user {
    id
    full_name
    __typename
  }
  __typename
}

fragment soldListingInfo on PublicSoldListingInfo {
  published_at
  unpublished_at
  price_currency_id
  price_currency
  price_currency_symbol
  price
  county
  district
  room_count
  floor
  living_room_count
  bathroom_count
  total_floor
  construction_year
  age
  age_group_id
  age_group_name
  tenure
  tenure_id
  type_id
  type
  type_group_id
  type_group
  category_id
  category
  net_area
  area
  gross_area
  plot_area
  misc_area
  area_symbol
  latitude
  longitude
  office_image
  has_lift
  has_parking_space
  has_swimming_pool
  has_balcony
  has_terrace
  has_storage_room
  has_air_conditioning
  has_garden_area
  source_listing_no
  images {
    url
    __typename
  }
  analytics {
    first_price
    m2_price
    days_on_market
    price_change_rate
    pricing_ratio
    cnt_similars_fresh
    cnt_similars_tired
    similars_position
    return_monthly_inc_capt
    __typename
  }
  __typename
}
`,
  VIEW_LISTING_HISTORY: `query VIEW_LISTING_HISTORY($id: ID!) {
  listing_history(id: $id) {
    type
    note
    id
    price
    price_currency
    price_currency_symbol
    old_value
    new_value
    created_at
    __typename
  }
}
`,
  VIEW_LISTING_ANALYTICS: `query VIEW_LISTING_ANALYTICS($id: ID!, $withSimilarsExpired: Boolean!, $withSimilarsFresh: Boolean!, $withSimilarsTired: Boolean!, $withReturnOfInvestment: Boolean!, $withTransaction: Boolean!) {
  listing(id: $id) {
    ...listingDetailFields
    __typename
  }
}

fragment listingSimilarFields on Listing {
  id
  tenure_id
  tenure
  type
  type_id
  category_id
  category
  is_transfer
  type_group_id
  type_group
  contact_type_id
  contact_type
  price
  price_currency
  price_currency_symbol
  price_currency_id
  area
  net_area
  gross_area
  plot_area
  misc_area
  area_symbol
  room_count
  living_room_count
  floor
  total_floor
  bathroom_count
  age
  source
  construction_year
  source_id
  source_listing_no
  latitude
  longitude
  published_at
  unpublished_at
  status
  county
  district
  ownership
  listingMeta {
    id
    url
    __typename
  }
  listingImages(first: 1) {
    data {
      ...listingImageFields
      __typename
    }
    __typename
  }
  analytics {
    id
    listing_id
    first_price
    m2_price
    price_currency
    price_currency_symbol
    days_on_market
    similars_position
    return_monthly_inc_capt
    __typename
  }
  __typename
}

fragment listingDetailFields on Listing {
  id
  latitude
  longitude
  tenure_id
  ownership
  analytics {
    id
    listing_id
    first_price
    m2_price
    price_currency
    price_currency_symbol
    days_on_market
    similars_position
    cnt_similars_transaction
    return_monthly_inc_capt
    suggested_monthly_price_income_capt
    suggested_yearly_price_income_capt
    yield_inc_capt
    price_change_count
    price_change_rate
    price_change_amount
    price_change_detail {
      old_value
      new_value
      price_currency
      price_currency_symbol
      created_at
      __typename
    }
    pricing_ratio
    avg_suggested_m2_price
    avg_suggested_m2_price_min
    avg_suggested_m2_price_max
    avg_m2_price_fresh
    avg_m2_price_tired
    avg_m2_price_expired
    avg_m2_price_transaction
    avg_price_fresh
    avg_price_expired
    avg_price_transaction
    avg_price_tired
    avg_similars_dom_fresh
    avg_similars_dom_tired
    avg_similars_dom_expired
    avg_similars_dom_transaction
    cnt_similars_fresh
    cnt_similars_tired
    cnt_similars_expired
    avg_suggested_price
    avg_suggested_price_min
    avg_suggested_price_max
    location_m2_price
    location_price
    created_at
    similars_detail_expired @include(if: $withSimilarsExpired) {
      ...listingSimilarFields
      __typename
    }
    similars_detail_fresh @include(if: $withSimilarsFresh) {
      ...listingSimilarFields
      __typename
    }
    similars_detail_tired @include(if: $withSimilarsTired) {
      ...listingSimilarFields
      __typename
    }
    similars_detail_inc_capt @include(if: $withReturnOfInvestment) {
      ...listingSimilarFields
      __typename
    }
    similars_detail_transaction @include(if: $withTransaction) {
      ...soldListing
      __typename
    }
    __typename
  }
  __typename
}

fragment soldListing on PublicSoldListing {
  id
  price
  converted_price
  price_currency_id
  price_currency
  price_currency_symbol
  m2_price
  closed_by
  discount_percentage
  listing {
    ...soldListingInfo
    __typename
  }
  closing_days
  closed_at
  created_at
  created_at_tz
  updated_at
  updated_at_tz
  office {
    id
    name
    __typename
  }
  user {
    id
    full_name
    __typename
  }
  __typename
}

fragment soldListingInfo on PublicSoldListingInfo {
  published_at
  unpublished_at
  price_currency_id
  price_currency
  price_currency_symbol
  price
  county
  district
  room_count
  floor
  living_room_count
  bathroom_count
  total_floor
  construction_year
  age
  age_group_id
  age_group_name
  tenure
  tenure_id
  type_id
  type
  type_group_id
  type_group
  category_id
  category
  net_area
  area
  gross_area
  plot_area
  misc_area
  area_symbol
  latitude
  longitude
  office_image
  has_lift
  has_parking_space
  has_swimming_pool
  has_balcony
  has_terrace
  has_storage_room
  has_air_conditioning
  has_garden_area
  source_listing_no
  images {
    url
    __typename
  }
  analytics {
    first_price
    m2_price
    days_on_market
    price_change_rate
    pricing_ratio
    cnt_similars_fresh
    cnt_similars_tired
    similars_position
    return_monthly_inc_capt
    __typename
  }
  __typename
}

fragment listingImageFields on ListingImage {
  id
  url
  __typename
}
`,
} as const;
