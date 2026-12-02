SATCB.Widgets.FrequentlyBoughtTogether = (function (obj) {

    // Port of the original app's frequentlyBoughtTogether.js. Products come from /Home/GetFBTCustomBundleProducts and
    // /Home/GetFBTGlobalBundleProducts (camelCase, prices already in the shopper's active currency); the bundle
    // discount for "Go to checkout" comes from /Home/AddCartDiscount.

    var $ = SATCB.$;
    var model = (SATCB.WidgetSettings && SATCB.WidgetSettings.data && SATCB.WidgetSettings.data.frequentlyBoughtTogetherSettings) || {};
    var storagePrefix = 'satcb-' + satcb_shop + '-';
    var currentBundles = {};

    //#region Defaults

    model.translations = $.extend({
        addToCart: 'Add selected to cart',
        buyNow: 'Buy now',
        preparingCheckout: 'Preparing checkout...',
        totalPrice: 'Total price',
        youSave: 'You save',
        thisItem: 'This item',
        soldOut: 'Sold out',
        addedToCartMessage: 'Item Added to Cart',
        inCart: 'In your cart',
        cartPageTitle: 'Complete the bundle'
    }, model.translations || {});

    // Settings added later; missing means the original behaviour (classic layout, every product ticked, no ratings,
    // nothing on the cart page).
    model.layout = model.layout === 'list' ? 'list' : 'classic';
    model.preselectProducts = model.preselectProducts !== false;
    model.showRatings = model.showRatings === true;
    model.showOnCartPage = model.showOnCartPage === true;

    if (!Object.prototype.hasOwnProperty.call(model, 'onAddtoCart')) {
        model.onAddtoCart = model.skipCart ? 'goToCheckout' : 'goToCart';
    }

    model.bundles = model.bundles || [];
    // The settings page stores the method values as strings ("1"), the original app compared them as numbers.
    model.recommendationMethods = (model.recommendationMethods || []).map(function (m) { return parseInt(m, 10); }).filter(function (m) { return m > 0; });

    //#endregion Defaults

    //#region Helpers

    var esc = function (value) {
        return $('<div></div>').text(value === null || value === undefined ? '' : String(value)).html().replace(/"/g, '&quot;');
    };

    var money = function (amount) {
        return SATCB.formatMoney(amount, satcb_moneyFormat);
    };

    var storageGet = function (key) {
        try { return localStorage.getItem(storagePrefix + key); } catch (e) { return null; }
    };

    var storageSet = function (key, value) {
        try { localStorage.setItem(storagePrefix + key, value); } catch (e) { }
    };

    var storageRemove = function (key) {
        try { localStorage.removeItem(storagePrefix + key); } catch (e) { }
    };

    var bundleProductId = function (p) {
        return p ? (p.id !== undefined ? p.id : p.Id) : null;
    };

    var showNotification = function (message) {
        if (!message || $('.satcb_quick-notification').length) {
            return;
        }
        $('<div class="satcb_quick-notification"></div>').text(message).appendTo('body');
        setTimeout(function () {
            $('.satcb_quick-notification').remove();
        }, 3000);
    };

    var activeCurrency = function () {
        return window.Shopify && Shopify.currency ? Shopify.currency : { active: '', rate: '1.0' };
    };

    // Fixed bundle discounts are saved in the store currency; product prices arrive in the active currency.
    var currencyRate = function () {
        return parseFloat(activeCurrency().rate) || 1;
    };

    // Runs addCart for each item one after another (the original app's multiRequestsSequentially).
    var addItemsSequentially = function (items) {
        return items.reduce(function (chain, item) {
            return chain.then(function () { return SATCB.Helpers.addCart(item); });
        }, $.Deferred().resolve().promise());
    };

    // the original app's processCartUpdate: with the cart slider, show a toast and refresh it; otherwise reload the page
    // and show the toast after the reload.
    var processCartUpdate = function () {
        if (SATCB.Widgets.CartSlider && typeof SATCB.Widgets.CartSlider.openSlider === 'function') {
            showNotification(SATCB.t(model.translations.addedToCartMessage));
            SATCB.Helpers.postATCCallback(null, null);
            if (typeof SATCB.Helpers.openCartSlider === 'function') {
                SATCB.Helpers.openCartSlider();
            }
            return;
        }

        var reload = function () {
            storageSet('fbt-added', 'true');
            window.location.reload();
        };

        // Cart page: reload so the theme shows the new lines. Elsewhere, update the theme's cart count in place when we
        // know how (Horizon's cart:update event, Dawn's cart-icon-bubble section) and keep the shopper on the page.
        if (isCartPage()) {
            reload();
            return;
        }
        refreshThemeCart().done(function (refreshed) {
            if (refreshed) {
                showNotification(SATCB.t(model.translations.addedToCartMessage));
            }
            else {
                reload();
            }
        }).fail(reload);
    };

    var isCartPage = function () {
        return /\/cart\/?$/.test(window.location.pathname);
    };

    // Resolves true when the theme's cart count was updated without a reload.
    var refreshThemeCart = function () {
        var dfr = $.Deferred();
        var horizon = !!document.querySelector('cart-icon, cart-drawer-component');
        var $bubble = $('#cart-icon-bubble');
        if (!horizon && !$bubble.length) {
            return dfr.resolve(false).promise();
        }
        $.getJSON('/cart.js').done(function (cart) {
            if (horizon) {
                try {
                    document.dispatchEvent(new CustomEvent('cart:update', { bubbles: true, detail: { resource: cart, sourceId: 'satcb-fbt', data: { itemCount: cart.item_count, source: 'satcb-fbt' } } }));
                } catch (e) { }
                dfr.resolve(true);
                return;
            }
            $.getJSON('/?sections=cart-icon-bubble').done(function (sections) {
                var html = sections && sections['cart-icon-bubble'];
                var $inner = html ? $('<div></div>').html(html).find('.shopify-section').first() : $();
                if ($inner.length) {
                    $bubble.html($inner.html());
                    dfr.resolve(true);
                }
                else {
                    dfr.resolve(false);
                }
            }).fail(function () { dfr.resolve(false); });
        }).fail(function () { dfr.resolve(false); });
        return dfr.promise();
    };

    //#endregion Helpers

    //#region processGlobalBundle

    var processGlobalBundle = function (pid, globalBundle, rIds) {
        $.ajax({
            url: SATCB.envFor('frequentlyBoughtTogether') + '/Home/GetFBTGlobalBundleProducts',
            dataType: 'json',
            data: {
                shop: satcb_shop, pid: pid, rms: model.recommendationMethods.join(","), randomOrder: !!model.randomOrder,
                bundledProductsCount: model.bundledProductsCount || 3, rIds: rIds || '',
                currency: activeCurrency().active, currencyRate: activeCurrency().rate
            },
            success: function (data) {
                if (data.success && data.items && data.items.length > 0) {
                    initFBT(data.items, globalBundle);
                }
            }
        });
    };

    //#endregion processGlobalBundle

    //#region initFBT

    // inCartIds (cart page only): products already in the cart; shown ticked and not added again.
    var initFBT = function (items, bundle, inCartIds) {
        inCartIds = inCartIds || [];
        var isInCart = function (id) { return inCartIds.some(function (x) { return parseFloat(x) === parseFloat(id); }); };

        if (!$('.fbt-quantity-control-list').length) {
            $('body').append('<ul class="fbt-quantity-control-list satcb-quantity-hidden"><li data-value="1">1</li><li data-value="2">2</li><li data-value="3">3</li><li data-value="4">4</li><li data-value="5">5</li><li data-value="6">6</li><li data-value="7">7</li><li data-value="8">8</li><li data-value="9">9</li><li class="other">9&lt;</li></ul>');
        }

        var fbtIndex = 0;
        $('.frequentlyBoughtTogether-shopper').each(function () {
            if ($(this).data('index') && $(this).data('index') > fbtIndex) {
                fbtIndex = $(this).data('index');
            }
        });
        fbtIndex++;

        currentBundles['currentBundle_' + fbtIndex] = {
            timestamp: new Date().toString(),
            discountType: bundle.discountType || 'noDiscount',
            discountValue: parseFloat(bundle.discountValue) || 0,
            // The products the shopper can actually buy here. A bundle product that is sold out or no longer loads would
            // otherwise keep the discount from ever applying.
            productIds: items.filter(function (p) { return p.allowBuy; }).map(function (p) { return p.id; })
        };

        if (!$('#satcb-fbt-button-style').length) {
            $('<style id="satcb-fbt-button-style"></style>').text(
                '.fbt-shopper-add-selected-to-cart { background-color: ' + model.buttonBackgroundColor + '; color: ' + model.buttonTextColor + '; }'
                + ' .fbt-shopper-add-selected-to-cart:hover { background-color: ' + model.buttonBackgroundColorOnHover + '; color: ' + model.buttonTextColorOnHover + '; }'
            ).appendTo('head');
        }

        var $fbt = $('<div class="frequentlyBoughtTogether-shopper satcb-widget fbt-layout-' + model.layout + (inCartIds.length ? ' fbt-cart-page' : '') + '" data-index="' + fbtIndex + '">'
            + '<div class="fbt-shopper-offerTitle" style="color: ' + esc(model.offerTitleColor) + '">' + esc(SATCB.t(inCartIds.length ? model.translations.cartPageTitle : bundle.title)) + '</div>'
            + '<div class="fbt-shopper-discountLabel" style="color: ' + esc(model.discountLabelColor) + '; display: ' + (bundle.discountType && bundle.discountType !== 'noDiscount' ? 'block' : 'none') + ';">' + esc(SATCB.t(bundle.discountLabel)) + '</div>'

            + '<div class="fbt-shopper-imageContainer"><div><ul class="fbt-shopper-images"></ul></div>'
            + '<div class="fbt-shopper-buttons">'

            + '<div class="fbt-shopper-total">'
            + '<span class="fbt-shopper-total-label">' + esc(SATCB.t(model.translations.totalPrice)) + ':</span>'
            + '<span class="fbt-shopper-total-price" style="color: ' + esc(model.productPriceColor) + '"></span>'
            + '<span class="fbt-shopper-total-compare-price" style="color: ' + esc(model.productComparePriceColor) + '"></span>'
            + '</div>'

            + '<div class="fbt-shopper-total-save">'
            + '<span class="fbt-shopper-total-save-label">' + esc(SATCB.t(model.translations.youSave)) + ':</span>'
            + '<span class="fbt-shopper-total-save-price"></span>'
            + '</div>'

            + '<div><button type="button" class="fbt-shopper-add-selected-to-cart">' + esc(SATCB.t(bundle.buttonText || (model.onAddtoCart === 'goToCheckout' ? model.translations.buyNow : model.translations.addToCart))) + '</button></div>'

            + '</div>' // fbt-shopper-buttons
            + '</div>' // fbt-shopper-imageContainer

            + '<div class="fbt-shopper-item-container"><ul class="fbt-shopper-items"></ul></div>'
            + '</div>');

        var $images = $fbt.find('.fbt-shopper-images');
        var $items = $fbt.find('.fbt-shopper-items');
        var borderColor = model.showImageBorder ? model.imageBorderColor : 'transparent';

        items.forEach(function (item, index) {
            var isFirst = index === 0;
            var isLast = index === items.length - 1;
            var productUrl = 'https://' + window.location.hostname + '/products/' + encodeURIComponent(item.handle);
            var defaultVariant = item.defaultVariant || (item.variants || [])[0] || {};
            var hidden = !item.allowBuy ? 'display: none;' : '';
            var img = '<img src="' + esc(item.imageUrl) + '" alt="' + esc(item.title) + '" loading="lazy" style="border-color: ' + esc(borderColor) + '" />';
            var inCart = isInCart(item.id);
            // Ticked: always for "This item" and products already in the cart, otherwise per "Products start ticked".
            var checked = item.allowBuy && (isFirst || inCart || model.preselectProducts);
            var shown = checked || !item.allowBuy ? '' : 'display: none;';
            var thumb = '<a class="fbt-shopper-item-thumb" href="' + esc(productUrl) + '" tabindex="-1" aria-hidden="true"><img src="' + esc(item.imageUrl) + '" alt="" loading="lazy" /></a>';

            $images.append('<li data-product="' + item.id + '" style="' + hidden + shown + '">' + (isFirst ? img : '<a href="' + esc(productUrl) + '">' + img + '</a>') + '</li>');

            if (!isLast) {
                $images.append('<li class="fbt-shopper-image-separator" style="' + hidden + shown + '"><span>+</span></li>');
            }

            var compareDecimal = defaultVariant.compareAtPrice > defaultVariant.price ? defaultVariant.compareAtPrice : defaultVariant.price;

            $items.append('<li data-product="' + item.id + '"' + (inCart ? ' class="fbt-in-cart"' : '') + '>'
                + '<input type="checkbox" ' + (checked ? 'checked ' : '') + (item.allowBuy && !inCart ? '' : 'disabled ') + 'class="fbt-shopper-item-checkbox" data-product="' + item.id + '" aria-label="' + esc(item.title) + '" />'
                + thumb
                + '<div class="fbt-shopper-item-label">'

                + (inCart ? '<span class="fbt-shopper-in-cart">' + esc(SATCB.t(model.translations.inCart)) + ': </span><span>' + esc(item.title) + '</span>'
                    : isFirst && !inCartIds.length ? '<span class="fbt-shopper-this-item">' + esc(SATCB.t(model.translations.thisItem)) + ': </span><span>' + esc(item.title) + '</span>'
                    : '<span><a href="' + esc(productUrl) + '" class="fbt-shopper-item-link" style="color: ' + esc(model.productLinkColor) + '">' + esc(item.title) + '</a></span>')

                + '<span class="fbt-shopper-rating" data-product="' + item.id + '"></span>'

                + '<div class="fbt-dropdown-quantity" data-product="' + item.id + '" style="display: ' + (item.allowBuy && model.showQuantityBox ? 'inline-block' : 'none') + '"><div class="fbt-quantity-control"><div class="fbt-quantity-control-select-view">1</div><input class="fbt-quantity-control-input ignore-theme" type="number" data-max="' + esc(defaultVariant.inventoryQuantity) + '" value="1" min="1" /></div></div>'

                + '<select id="fbt-shopper-' + fbtIndex + '-' + item.id + '-variant" class="fbt-shopper-variant-select" data-product="' + item.id + '" style="display: ' + ((item.variants || []).length > 1 && model.showVariantsDropdown ? 'inline-block' : 'none') + '"></select>'

                + '<span class="fbt-shopper-item-price" data-price-decimal="' + defaultVariant.price + '" style="color: ' + esc(model.productPriceColor) + '; ' + (model.showPrice ? '' : 'display: none;') + '"></span>'
                + '<span class="fbt-shopper-item-compare-price" data-compare-decimal="' + compareDecimal + '" style="color: ' + esc(model.productComparePriceColor) + '; ' + (model.showPrice && model.showComparePrice && defaultVariant.compareAtPrice > defaultVariant.price ? '' : 'display: none;') + '"></span>'

                + '</div>'
                + '</li>');

            var $select = $items.find('#fbt-shopper-' + fbtIndex + '-' + item.id + '-variant');
            $select.append($('<option disabled class="satcb-variant-label"></option>').text(item.optionName || ''));

            (item.variants || []).forEach(function (variant) {
                var label = variant.title + (variant.available ? '' : ' (' + SATCB.t(model.translations.soldOut) + ')');
                if (model.alwaysShowVariantInDropdown === 'true' || model.alwaysShowVariantInDropdown === true || item.hasDifferentPrices) {
                    label += ' - ' + $('<div></div>').html(money(variant.price)).text();
                }
                $('<option></option>')
                    .val(variant.id)
                    .prop('disabled', !variant.available)
                    .prop('selected', variant.id === defaultVariant.id)
                    .attr({
                        'data-max': variant.inventoryQuantity === null || variant.inventoryQuantity === undefined ? '' : variant.inventoryQuantity,
                        'data-img': variant.imageUrl || '',
                        'data-price-decimal': variant.price,
                        'data-compare-decimal': variant.compareAtPrice
                    })
                    .text(label)
                    .appendTo($select);
            });
        });

        if (!placeWidget($fbt)) {
            return;
        }

        if (typeof $fbt.satcb_animateCss === 'function') {
            $fbt.satcb_animateCss("fadeIn faster", null, true);
        }

        attachEvents($fbt);
        calculateTotal($fbt);
        loadRatings($fbt, items);

        $('body').trigger('satcb_fbt_ready').trigger('sr_fbt_ready');
    };

    // Same placement order as the original app: settings selector, #sr-fbt-holder / #satcb-fbt-holder, common product
    // sections, then right after the product form. Sits above Related Products / Recently Viewed when present.
    var placeWidget = function ($fbt) {
        if ($fbt.hasClass('fbt-cart-page')) {
            return placeOnCartPage($fbt);
        }
        var placement = model.placementElement;
        var $placement = null;
        try {
            $placement = placement ? $(placement) : null;
        } catch (e) { $placement = null; }

        if (placement && placement.indexOf('#quickView-shopper') === 0 && (!$placement || !$placement.length)) {
            return false;
        }

        var insertInto = function ($target) {
            if ($target.find('.frequentlyBoughtTogether-shopper').length) {
                $target.find('.frequentlyBoughtTogether-shopper').first().replaceWith($fbt);
            }
            else if ($target.find('.relatedProducts-shopper').length) {
                $fbt.insertBefore($target.find('.relatedProducts-shopper').first());
            }
            else if ($target.find('.recentlyViewed-shopper').length) {
                $fbt.insertBefore($target.find('.recentlyViewed-shopper').first());
            }
            else {
                $target.append($fbt);
            }
        };

        if ($placement && $placement.length) {
            insertInto($placement.first());
            return true;
        }

        if ($('#sr-fbt-holder, #satcb-fbt-holder').length) {
            $('#sr-fbt-holder, #satcb-fbt-holder').first().append($fbt);
            return true;
        }

        var widgetTargets = [".product.product_section.js-product_section", ".product-single", ".section.product_section:not(.is-flex)", ".product-single__bottom", ".product--outer", "#productHead", "#shopify-section-product-template > .product-page", "#shopify-section-product-template > .product-template", ".product-template section.single-product .wrapper", "#ProductSection--product-template", "#shopify-section-product-template", "#shopify-section-product-template > .product-template__container"];

        for (var i = 0; i < widgetTargets.length; i++) {
            var $target = $(widgetTargets[i]).first();
            if ($target.length && $target.is(':visible')) {
                if ($target.find('.frequentlyBoughtTogether-shopper').length) {
                    return false;
                }
                insertInto($target);
                if (widgetTargets[i] === ".product-template section.single-product .wrapper" || widgetTargets[i] === "#shopify-section-product-template > .product-template") {
                    $fbt.css("padding", "10px 0");
                }
                return true;
            }
        }

        if (SATCB.Helpers && typeof SATCB.Helpers.initSelectors === 'function' && !satcb_formSelector && SATCB.WidgetSettings && SATCB.WidgetSettings.data) {
            try { SATCB.Helpers.initSelectors(SATCB.WidgetSettings.data); } catch (e) { }
        }
        var $form = satcb_formSelector ? $(satcb_formSelector).first() : $();
        if (!$form.length) {
            $form = $("form[action*='/cart/add']").first();
        }
        if ($form.length) {
            $fbt.insertAfter($form);
            return true;
        }
        return false;
    };

    // Cart page: under the cart lines (Dawn #main-cart-footer, Horizon cart page), never inside a cart drawer.
    var placeOnCartPage = function ($fbt) {
        var $footer = $('#main-cart-footer, main .cart__footer').first();
        if ($footer.length) {
            // Dawn-style themes: the footer section has no side margins of its own, so use the theme's page width.
            $('<div class="page-width satcb-fbt-cart-wrap"></div>').append($fbt).insertBefore($footer);
            return true;
        }
        var $form = $('main form[action*="/cart"]').not('[action*="/cart/add"]').first();
        if ($form.length) {
            $fbt.insertAfter($form);
            return true;
        }
        var $main = $('main').first();
        if ($main.length) {
            $main.append($fbt);
            return true;
        }
        return false;
    };

    // Review stars from the standard reviews.rating / reviews.rating_count product metafields (Judge.me, Loox,
    // Yotpo, Shopify Product Reviews and others write them). Products without a rating show nothing.
    var loadRatings = function ($fbt, items) {
        if (!model.showRatings || !items.length) {
            return;
        }
        $.ajax({
            url: SATCB.envFor('frequentlyBoughtTogether') + '/Home/GetFBTProductRatings',
            dataType: 'json',
            data: { shop: satcb_shop, ids: items.map(function (p) { return p.id; }).join(',') }
        }).done(function (data) {
            if (!data || !data.success || !data.ratings) {
                return;
            }
            $fbt.find('.fbt-shopper-rating').each(function () {
                var r = data.ratings[$(this).attr('data-product')];
                if (!r || !(r.rating > 0)) {
                    return;
                }
                var scale = r.scaleMax > 0 ? r.scaleMax : 5;
                var pct = Math.max(0, Math.min(100, r.rating / scale * 100));
                var label = (Math.round(r.rating * 10) / 10) + ' / ' + scale + (r.count > 0 ? ' (' + r.count + ')' : '');
                $(this).attr({ role: 'img', 'aria-label': label }).html(
                    '<span class="fbt-stars" aria-hidden="true"><span class="fbt-stars-fill" style="width: ' + pct + '%"></span></span>'
                    + (r.count > 0 ? '<span class="fbt-rating-count" aria-hidden="true">(' + r.count + ')</span>' : ''));
            });
        });
    };

    //#endregion initFBT

    //#region attachEvents

    var hideQuantityPopup = function () {
        $('.fbt-quantity-control-list').removeClass('satcb-quantity-flip-in').addClass('satcb-quantity-hidden');
    };

    var attachEvents = function (rootEl) {

        rootEl.find('.fbt-shopper-variant-select').on('change', function () {
            var selected = $(this).find('option:selected');
            var productId = $(this).attr('data-product');
            var $li = $(this).closest('li');

            $li.find('.fbt-shopper-item-price').attr('data-price-decimal', selected.attr('data-price-decimal'));
            $li.find('.fbt-shopper-item-compare-price').attr('data-compare-decimal', selected.attr('data-compare-decimal'));
            $li.find('.fbt-quantity-control-input').attr('data-max', selected.attr('data-max'));

            if (selected.attr('data-img')) {
                rootEl.find('.fbt-shopper-images > li[data-product="' + productId + '"] img').attr('src', selected.attr('data-img'));
                $li.find('.fbt-shopper-item-thumb img').attr('src', selected.attr('data-img'));
            }

            calculateTotal(rootEl);
        });

        var lastEl = rootEl.find('.fbt-shopper-images > li:visible:last');
        if (lastEl.hasClass('fbt-shopper-image-separator')) {
            lastEl.hide();
        }

        var refreshSeparators = function () {
            rootEl.find(".fbt-shopper-images > li[data-product]:visible").each(function () {
                $(this).next().show();
            });
            var $last = rootEl.find('.fbt-shopper-images > li:visible:last');
            if ($last.hasClass('fbt-shopper-image-separator')) {
                $last.hide();
            }
        };

        rootEl.find('.fbt-shopper-item-checkbox').on('change', function () {
            var image = rootEl.find('.fbt-shopper-images > li[data-product="' + $(this).attr('data-product') + '"]');
            var $select = $(this).closest('li').find('.fbt-shopper-variant-select');

            if ($(this).prop('checked')) {
                $select.prop('disabled', false);
                image.fadeIn(1000, refreshSeparators);
                image.next('.fbt-shopper-image-separator').fadeIn(1000);
            }
            else {
                $select.prop('disabled', true);
                image.fadeOut(500, refreshSeparators);
                image.next('.fbt-shopper-image-separator').fadeOut(500);
            }

            calculateTotal(rootEl);
        });

        rootEl.find('.fbt-quantity-control-select-view').on('click', function (e) {
            e.preventDefault();

            var $qtyPopup = $('.fbt-quantity-control-list');
            $qtyPopup.attr('data-index', rootEl.data('index'));
            $qtyPopup.attr('data-product', $(this).closest('.fbt-dropdown-quantity').attr('data-product'));

            $qtyPopup.find('li.selected').removeClass('selected');
            $qtyPopup.find('li[data-value="' + $(this).text() + '"]').addClass('selected');

            $qtyPopup.css('top', $(this).offset().top - 170);

            var offsetLeft = $(this).offset().left - 98;
            var offsetRight = ($(window).width() - ($(this).offset().left + $(this).outerWidth())) - 98;

            if (offsetLeft < 10) {
                $qtyPopup.css({ left: 10, right: 'auto' });
            }
            else if (offsetRight < 10) {
                $qtyPopup.css({ right: 10, left: 'auto' });
            }
            else {
                $qtyPopup.css({ left: offsetLeft, right: 'auto' });
            }

            $qtyPopup.removeClass('satcb-quantity-hidden satcb-quantity-flip-out').addClass('satcb-quantity-flip-in');
        });

        rootEl.find('.fbt-quantity-control-input').on('keypress', function (e) {
            if (e.which === 13) {
                e.preventDefault();
                applyTypedQuantity($(this));
            }
            else if (e.which !== 8 && e.which !== 0 && (e.which < 48 || e.which > 57)) {
                return false;
            }
        });

        rootEl.find('.fbt-shopper-add-selected-to-cart').on('click', function (e) {
            e.preventDefault();
            addSelectedToCart(rootEl, $(this));
        });
    };

    var applyTypedQuantity = function ($input) {
        var val = parseInt($input.val(), 10);
        var max = parseInt($input.attr('data-max'), 10);
        if (val > 0) {
            if (max > 0 && val > max) {
                val = max;
            }
            $input.closest('.fbt-quantity-control').find('.fbt-quantity-control-select-view').text(val);
            calculateTotal($input.closest('.frequentlyBoughtTogether-shopper'));
        }
        $input.hide();
    };

    // One set of document handlers for every FBT on the page (original bound them per widget).
    var bindDocumentHandlers = function () {
        if (obj._documentHandlersBound) {
            return;
        }
        obj._documentHandlersBound = true;

        $(document).on('click', '.fbt-quantity-control-list > li', function (e) {
            e.preventDefault();
            var el = $(this);
            var $list = el.closest('.fbt-quantity-control-list');
            var rootEl = $('.frequentlyBoughtTogether-shopper[data-index="' + $list.attr('data-index') + '"]');
            var $qty = rootEl.find('.fbt-dropdown-quantity[data-product="' + $list.attr('data-product') + '"]');
            var input = $qty.find('.fbt-quantity-control-input');

            if (el.hasClass('other')) {
                input.show().trigger('focus');
                var tmp = input.val();
                input.val('').val(tmp);
            }
            else {
                $list.find('li').removeClass('selected');
                el.addClass('selected');
                $qty.find('.fbt-quantity-control-select-view').text(el.attr('data-value'));
                input.val(el.attr('data-value'));
                calculateTotal(rootEl);
            }

            $list.removeClass('satcb-quantity-flip-in').addClass('satcb-quantity-flip-out');
            setTimeout(function () {
                $list.addClass('satcb-quantity-hidden');
            }, 250);
        });

        $(document).on('mouseup', function (e) {
            var $qtyPopup = $('.fbt-quantity-control-list');
            if (!$qtyPopup.is(e.target) && $qtyPopup.has(e.target).length === 0) {
                hideQuantityPopup();
            }

            $('.fbt-quantity-control .fbt-quantity-control-input:visible').each(function () {
                if (!$(this).is(e.target)) {
                    applyTypedQuantity($(this));
                }
            });
        });
    };

    //#endregion attachEvents

    //#region addSelectedToCart

    var addSelectedToCart = function (rootEl, thisBtn) {
        thisBtn.prop('disabled', true);

        var fbtItems = [];
        rootEl.find('.fbt-shopper-items > li').each(function () {
            if ($(this).find('.fbt-shopper-item-checkbox').prop('checked') && !$(this).hasClass('fbt-in-cart')) {
                var item = {
                    variantId: $(this).find('.fbt-shopper-variant-select option:selected').val(),
                    quantity: parseInt($(this).find('.fbt-quantity-control-select-view').text(), 10) || 1,
                    widget: 'ignore-cart-slider'
                };
                if (model.trackingEnabled) {
                    item.properties = { "_Added with Frequently Bought Together": "" };
                }
                fbtItems.push(item);
            }
        });

        if (!fbtItems.length) {
            thisBtn.prop('disabled', false);
            return;
        }

        addItemsSequentially(fbtItems).always(function () {
            thisBtn.prop('disabled', false);

            // Bundles added in the last 10 hours that qualify for a discount; sent to AddCartDiscount at checkout.
            var stored = getFBTStorage();

            var currentBundle = currentBundles['currentBundle_' + rootEl.data('index')];
            if (currentBundle && currentBundle.discountIsEligible) {
                stored.push({ timestamp: new Date().toString(), discountType: currentBundle.discountType, discountValue: currentBundle.discountValue, productIds: currentBundle.productIds });
            }
            storageSet('frequentlyBoughtTogether', JSON.stringify(stored));

            if (model.onAddtoCart === 'goToCheckout') {
                if (model.translations.preparingCheckout) {
                    thisBtn.text(SATCB.t(model.translations.preparingCheckout));
                }

                checkoutWithDiscount();
            }
            else if (model.onAddtoCart === 'goToCart' && !(SATCB.Widgets.CartSlider && typeof SATCB.Widgets.CartSlider.openSlider === 'function')) {
                window.location.href = '/cart';
            }
            else {
                processCartUpdate();
            }
        });
    };

    //#endregion addSelectedToCart

    //#region calculateTotal

    var calculateTotal = function (rootEl) {
        setTimeout(function () {
            var totalPrice = 0;
            var totalCompare = 0;
            var totalCount = 0;
            var discountPercentage = '';
            var currentBundle = currentBundles['currentBundle_' + rootEl.data('index')];
            if (!currentBundle) {
                return;
            }

            currentBundle.discountIsEligible = rootEl.find(".fbt-shopper-item-checkbox:checked").length === currentBundle.productIds.length
                && currentBundle.discountType !== 'noDiscount' && currentBundle.discountValue > 0;

            var minQuantity = 0;
            rootEl.find(".fbt-shopper-items > li").each(function () {
                var quantity = parseInt($(this).find('.fbt-quantity-control-select-view').text(), 10) || 1;
                if (minQuantity === 0 || quantity < minQuantity) {
                    minQuantity = quantity;
                }
            });

            rootEl.find(".fbt-shopper-items > li").each(function () {
                var elPrice = $(this).find('.fbt-shopper-item-price');
                var elCompare = $(this).find('.fbt-shopper-item-compare-price');
                var price = parseFloat(elPrice.attr('data-price-decimal')) || 0;
                var comparePrice = parseFloat(elCompare.attr('data-compare-decimal')) || 0;
                if (comparePrice < price) {
                    comparePrice = price;
                }

                var showCompare = model.showPrice && model.showComparePrice && comparePrice > price;

                if ($(this).find('.fbt-shopper-item-checkbox').prop('checked')) {
                    var quantity = parseInt($(this).find('.fbt-quantity-control-select-view').text(), 10) || 1;

                    if (currentBundle.discountIsEligible) {
                        var discountedPrice = price;

                        if (currentBundle.discountType === 'percentage') {
                            discountedPrice -= price * currentBundle.discountValue / 100;
                            discountPercentage = ' (' + currentBundle.discountValue + '%)';
                        }
                        else if (currentBundle.discountType === 'fixedAmount') {
                            // Capped per item without changing the bundle's saved value (the server checks it).
                            discountedPrice -= Math.min(currentBundle.discountValue * currencyRate(), discountedPrice);
                        }

                        // The discount applies to complete sets only; extra quantity is full price.
                        totalPrice += minQuantity * discountedPrice + (quantity - minQuantity) * price;
                        totalCompare += quantity * price;

                        elPrice.html(money(discountedPrice));
                        elCompare.html(money(price));
                        elCompare.toggle(!!model.showPrice);
                    }
                    else {
                        totalPrice += quantity * price;
                        totalCompare += quantity * comparePrice;

                        elPrice.html(money(price));
                        elCompare.html(money(comparePrice));
                        elCompare.toggle(!!showCompare);
                    }

                    totalCount++;
                }
                else {
                    elPrice.html(money(price));
                    elCompare.html(money(comparePrice));
                    elCompare.toggle(!!showCompare);
                }
            });

            var showTotalCompare = totalCompare > totalPrice && (currentBundle.discountIsEligible || model.showPrice && model.showComparePrice);

            rootEl.find('.fbt-shopper-total-price').html(money(totalPrice));
            rootEl.find('.fbt-shopper-total-compare-price').html(showTotalCompare ? money(totalCompare) : '');
            rootEl.find('.fbt-shopper-total-save-price').html(showTotalCompare ? money(totalCompare - totalPrice) + discountPercentage : '');
            rootEl.find('.fbt-shopper-total-save').toggle(!!showTotalCompare);
            rootEl.find('.fbt-shopper-buttons').toggle(totalCount > 0);
        }, 100);
    };

    //#endregion calculateTotal

    //#region Discount storage and checkout

    // The cart page discounted total and checkout buttons are in widgets/cartDiscounts.js (shared with Volume Discounts).

    // Bundles added in the last 10 hours (original getFBTStorage); cartDiscounts.js reads the same storage.
    var getFBTStorage = function () {
        var stored = [];
        try { stored = JSON.parse(storageGet('frequentlyBoughtTogether')) || []; } catch (e) { stored = []; }
        var fresh = stored.filter(function (x) { return x && (new Date() - new Date(x.timestamp)) / 3600000 <= 10; });
        if (fresh.length !== stored.length) {
            fresh.length ? storageSet('frequentlyBoughtTogether', JSON.stringify(fresh)) : storageRemove('frequentlyBoughtTogether');
        }
        return fresh;
    };

    // "Go to checkout": creates the discount code for the cart (volume discounts + bundles), then goes to checkout.
    var checkoutWithDiscount = function () {
        if (SATCB.Widgets.CartDiscounts && typeof SATCB.Widgets.CartDiscounts.checkoutWithDiscount === 'function') {
            SATCB.Widgets.CartDiscounts.checkoutWithDiscount();
            return;
        }
        var fbtDiscounts = getFBTStorage();
        SATCB.Helpers.getCart().done(function (cart) {
            $.ajax({
                url: SATCB.envFor('frequentlyBoughtTogether') + '/Home/AddCartDiscount',
                type: 'POST',
                contentType: 'application/json',
                dataType: 'json',
                data: JSON.stringify({
                    shop: satcb_shop,
                    currencyRate: currencyRate(),
                    cart: {
                        item_count: cart.item_count, total_price: cart.total_price, original_total_price: cart.original_total_price,
                        items: (cart.items || []).map(function (i) { return { product_id: i.product_id, variant_id: i.variant_id, quantity: i.quantity, price: i.price, line_price: i.line_price, original_price: i.original_price, original_line_price: i.original_line_price }; })
                    },
                    fbtDiscounts: fbtDiscounts
                })
            }).done(function (result) {
                if (result && result.success && result.discountCode) {
                    try { fetch('/discount/' + encodeURIComponent(result.discountCode)); } catch (e) { }
                    SATCB.Helpers.gotoCheckout(result.discountCode);
                }
                else {
                    SATCB.Helpers.gotoCheckout();
                }
            }).fail(function () {
                SATCB.Helpers.gotoCheckout();
            });
        });
    };

    //#endregion Discount storage and checkout

    // "Complete the bundle" on the cart page (setting showOnCartPage). Picks a custom bundle that is partly in the cart,
    // otherwise the global bundle of the first cart product, and offers the products that are not in the cart yet.
    obj.startCartWidget = function () {
        if (!model.showOnCartPage || obj._cartWidgetStarted || !isCartPage() || $('.fbt-cart-page').length) {
            return;
        }
        obj._cartWidgetStarted = true;
        bindDocumentHandlers();

        $.getJSON('/cart.js').done(function (cart) {
            var cartIds = (cart.items || []).map(function (i) { return i.product_id; });
            if (!cartIds.length) {
                return;
            }
            var inCart = function (id) { return cartIds.some(function (x) { return parseFloat(x) === parseFloat(id); }); };

            var bundle = model.bundles.filter(function (b) {
                if (b.enabled !== true || !b.products || b.products.length < 2) {
                    return false;
                }
                var ids = b.products.map(bundleProductId);
                return ids.some(inCart) && !ids.every(inCart);
            })[0];

            var show = function (items, settings) {
                // Nothing left to add when every offered product is already in the cart.
                if (items && items.length > 1 && !items.every(function (p) { return inCart(p.id) || !p.allowBuy; })) {
                    initFBT(items, settings, cartIds);
                }
            };

            if (bundle) {
                var ids = bundle.products.map(bundleProductId);
                var pid = ids.filter(inCart)[0];
                $.ajax({
                    url: SATCB.envFor('frequentlyBoughtTogether') + '/Home/GetFBTCustomBundleProducts',
                    dataType: 'json',
                    data: { shop: satcb_shop, pid: pid, productIds: ids.join(','), currency: activeCurrency().active, currencyRate: activeCurrency().rate }
                }).done(function (data) {
                    if (data && data.success) {
                        show(data.items, bundle);
                    }
                });
            }
            else if (model.globalBundlesEnabled) {
                // Shopify recommendations need the product page, so the cart page uses the other methods only.
                var methods = model.recommendationMethods.filter(function (m) { return m !== 1; });
                if (!methods.length) {
                    return;
                }
                var globalBundle = { title: model.offerTitle, discountLabel: model.discountLabel, discountType: model.discountType, discountValue: model.discountValue };
                $.ajax({
                    url: SATCB.envFor('frequentlyBoughtTogether') + '/Home/GetFBTGlobalBundleProducts',
                    dataType: 'json',
                    data: {
                        shop: satcb_shop, pid: cartIds[0], rms: methods.join(','), randomOrder: !!model.randomOrder,
                        bundledProductsCount: model.bundledProductsCount || 3, rIds: '', currency: activeCurrency().active, currencyRate: activeCurrency().rate
                    }
                }).done(function (data) {
                    if (data && data.success) {
                        show(data.items, globalBundle);
                    }
                });
            }
        });
    };

    obj.startWidget = function (productId, placementSelector) {
        // TAE region start
        if (SATCB.OS20 && SATCB.IsTaeEnforce && $("div.shopify-app-block div.app-block-sr-main").length == 0) {
            return;
        }
        // End TAE region

        if (!productId) {
            return;
        }

        if (placementSelector) {
            model.placementElement = placementSelector;
        }

        if (storageGet('fbt-added')) {
            showNotification(SATCB.t(model.translations.addedToCartMessage));
            storageRemove('fbt-added');
        }

        if (model.customCSS && !$('#satcb-fbt-custom-css').length) {
            $('<style type="text/css" id="satcb-fbt-custom-css"></style>').text(model.customCSS).appendTo('head');
        }

        bindDocumentHandlers();

        var fbtBundles = model.bundles.filter(function (x) {
            return x.enabled === true && x.products && x.products.some(function (p) { return parseFloat(bundleProductId(p)) === parseFloat(productId); });
        });

        if (fbtBundles.length > 0) {
            var selectedBundle = fbtBundles[0];
            $.ajax({
                url: SATCB.envFor('frequentlyBoughtTogether') + '/Home/GetFBTCustomBundleProducts',
                dataType: 'json',
                data: {
                    shop: satcb_shop, pid: productId, productIds: selectedBundle.products.map(bundleProductId).join(","),
                    currency: activeCurrency().active, currencyRate: activeCurrency().rate
                },
                success: function (data) {
                    if (data.success && data.items && data.items.length > 0) {
                        initFBT(data.items, selectedBundle);
                    }
                }
            });
        }
        else if (model.globalBundlesEnabled) {
            var globalBundle = { title: model.offerTitle, discountLabel: model.discountLabel, discountType: model.discountType, discountValue: model.discountValue };

            if (model.recommendationMethods.indexOf(1) >= 0 && SATCB.Helpers && typeof SATCB.Helpers.getRecommendations === 'function') {
                SATCB.Helpers.getRecommendations(productId).done(function (data) {
                    processGlobalBundle(productId, globalBundle, ((data && data.products) || []).map(function (p) { return p.id; }).join(","));
                });
            }
            else {
                processGlobalBundle(productId, globalBundle);
            }
        }

        if (model.customJS && !obj._customJsRan) {
            obj._customJsRan = true;
            try {
                $("<script>" + model.customJS + "</script>").appendTo(document.body);
            } catch (e) { }
        }
    };

    return obj;
}(SATCB.Widgets.FrequentlyBoughtTogether || {}));
