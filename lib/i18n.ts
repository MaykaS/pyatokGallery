import { cookies } from "next/headers";

import type { Dictionary, Locale } from "@/lib/types";

export const DEFAULT_LOCALE: Locale = "en";
export const LOCALE_COOKIE = "pyatok-locale";

const DICTIONARIES: Record<Locale, Dictionary> = {
  en: {
    admin: "Admin login",
    adminHelp: "Use the shared password to upload, edit, or remove artworks.",
    adminLogin: "Admin Login",
    addArtwork: "Add to gallery",
    all: "All",
    apply: "Apply",
    artistName: "Pyatok",
    backToGallery: "Back to gallery",
    cancel: "Cancel",
    createdMessage: "Artwork added to the gallery.",
    dashboardSubtitle: "Manage the public collection",
    dashboardTitle: "Admin Dashboard",
    delete: "Delete",
    deleteConfirm: "Delete this artwork?",
    deleteError: "Unable to delete the artwork.",
    deletedMessage: "Artwork deleted.",
    description: "Description",
    dimensions: "Dimensions",
    edit: "Edit",
    editArtwork: "Edit artwork",
    enter: "Enter",
    existingArtworks: "Existing artworks",
    galleryTitle: "Pyatok Gallery",
    image: "Image",
    incorrectPassword: "Incorrect password.",
    localeEnglish: "EN",
    localeRussian: "RU",
    logout: "Log out",
    medium: "Medium",
    noArtworks: "No artworks match the selected filter yet.",
    password: "Password",
    saveChanges: "Save changes",
    saveError: "Unable to save the artwork.",
    saving: "Saving…",
    uploading: "Uploading image… Please keep this page open.",
    imageRequired: "Please choose an image.",
    rotateLeft: "Rotate left",
    rotateRight: "Rotate right",
    resetRotation: "Reset rotation",
    rotationHelp: "Rotate by 90°. Save changes to apply. Rotation saves a still PNG at the original resolution.",
    rotationError: "Unable to rotate this image. Try a smaller JPG or PNG, or check your connection.",
    imageTooLarge: "The image or request is too large. Choose an image up to 50 MB and keep the description short.",
    imageFormatError: "Choose JPG, PNG, WebP, GIF, or AVIF. Export HEIC/TIFF photos as JPG first.",
    imageInvalid: "This file is not a valid supported image. Try exporting it as JPG.",
    imageUploadError: "Unable to upload the image. Please retry.",
    storageSizeError: "This image exceeds the storage limit. Choose a smaller image or ask the site owner to increase the bucket limit.",
    sessionExpired: "Your login has expired. Open the admin login in another tab, sign in, then retry here.",
    networkError: "Connection interrupted. Check your internet and retry. Your form details are still here.",
    sortLabel: "Sort",
    sortNewest: "Newest first",
    sortOldest: "Oldest first",
    title: "Title",
    updatedMessage: "Artwork updated.",
    uploadArtwork: "Upload new artwork",
    uploadHelp:
      "Choose JPG, PNG, WebP, GIF, or AVIF up to 50 MB. Original image quality is preserved. For HEIC or TIFF photos, export a JPG copy first.",
    year: "Year",
  },
  ru: {
    admin: "Вход для администратора",
    adminHelp:
      "Введите общий пароль, чтобы загружать, редактировать и удалять работы.",
    adminLogin: "Вход администратора",
    addArtwork: "Добавить в галерею",
    all: "Все",
    apply: "Применить",
    artistName: "Сагалин",
    backToGallery: "Назад в галерею",
    cancel: "Отмена",
    createdMessage: "Работа добавлена в галерею.",
    dashboardSubtitle: "Управление публичной коллекцией",
    dashboardTitle: "Панель администратора",
    delete: "Удалить",
    deleteConfirm: "Удалить эту работу?",
    deleteError: "Не удалось удалить работу.",
    deletedMessage: "Работа удалена.",
    description: "Описание",
    dimensions: "Размеры",
    edit: "Редактировать",
    editArtwork: "Редактировать работу",
    enter: "Войти",
    existingArtworks: "Существующие работы",
    galleryTitle: "Галерея Сагалин",
    image: "Изображение",
    incorrectPassword: "Неверный пароль.",
    localeEnglish: "EN",
    localeRussian: "RU",
    logout: "Выйти",
    medium: "Материал",
    noArtworks: "По выбранному фильтру пока нет работ.",
    password: "Пароль",
    saveChanges: "Сохранить изменения",
    saveError: "Не удалось сохранить работу.",
    saving: "Сохранение…",
    uploading: "Загрузка изображения… Не закрывайте страницу.",
    imageRequired: "Выберите изображение.",
    rotateLeft: "Повернуть влево",
    rotateRight: "Повернуть вправо",
    resetRotation: "Сбросить поворот",
    rotationHelp: "Поворот на 90°. Нажмите «Сохранить изменения», чтобы применить. Результат сохранится как неподвижное изображение PNG в исходном разрешении.",
    rotationError: "Не удалось повернуть изображение. Попробуйте JPG или PNG поменьше или проверьте соединение.",
    imageTooLarge: "Изображение или запрос слишком большой. Выберите файл до 50 МБ и сократите описание.",
    imageFormatError: "Выберите JPG, PNG, WebP, GIF или AVIF. Фотографии HEIC/TIFF сначала сохраните в формате JPG.",
    imageInvalid: "Файл не является поддерживаемым изображением. Попробуйте сохранить его в формате JPG.",
    imageUploadError: "Не удалось загрузить изображение. Попробуйте ещё раз.",
    storageSizeError: "Файл превышает ограничение хранилища. Выберите файл поменьше или попросите владельца сайта увеличить лимит.",
    sessionExpired: "Сеанс истёк. Войдите в панель администратора в другой вкладке, затем повторите попытку здесь.",
    networkError: "Соединение прервано. Проверьте интернет и повторите попытку. Заполненные данные сохранены в форме.",
    sortLabel: "Сортировка",
    sortNewest: "Сначала новые",
    sortOldest: "Сначала старые",
    title: "Название",
    updatedMessage: "Работа обновлена.",
    uploadArtwork: "Загрузить новую работу",
    uploadHelp:
      "Выберите JPG, PNG, WebP, GIF или AVIF до 50 МБ. Исходное качество сохраняется. Фотографии HEIC или TIFF сначала сохраните в формате JPG.",
    year: "Год",
  },
};

export async function getLocaleFromCookie(): Promise<Locale> {
  const cookieStore = await cookies();
  const locale = cookieStore.get(LOCALE_COOKIE)?.value;

  return isSupportedLocale(locale) ? locale : DEFAULT_LOCALE;
}

export function getLocaleDictionary(locale: Locale) {
  // Keeping translations in one small dictionary object makes it easy to learn:
  // each UI string has one source of truth, and the server can pick the right
  // language before rendering the page.
  return DICTIONARIES[locale];
}

export function isSupportedLocale(value: string | undefined): value is Locale {
  return value === "en" || value === "ru";
}
