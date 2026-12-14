idf_component_register(
    SRCS "main.c" "link_ble.c" "proto.c" "ui.c" "portal.c"
    INCLUDE_DIRS "."
    # The phone pages' background (/bg.jpg) and the API keys page: the same files Rune serves from
    # this computer (desktop/), so the two never drift apart. Symbols: _binary_portal_bg_jpg_*, _binary_keys_page_html_*.
    EMBED_FILES "../../../desktop/portal-bg.jpg" "../../../desktop/keys-page.html"
    REQUIRES bt nvs_flash esp_wifi esp_netif esp_event esp_http_server lwip esp_driver_usb_serial_jtag esp_driver_spi esp_driver_gpio json mbedtls esp_timer app_update)
file(READ "${CMAKE_CURRENT_LIST_DIR}/../VERSION" RL_VERSION)
string(STRIP "${RL_VERSION}" RL_VERSION)
target_compile_definitions(${COMPONENT_LIB} PRIVATE RUNE_LINK_VERSION="${RL_VERSION}")
if(RL_BUNDLE)
    target_compile_definitions(${COMPONENT_LIB} PRIVATE RL_BUNDLE=1)   # tdongle-bundle/build.sh
endif()
