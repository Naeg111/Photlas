package com.photlas.backend.dto;

/** Spec#163: ログインの API を呼んだ側の種類。送られてこないときは Web として扱う。 */
public enum ClientType {
    WEB,
    APP
}
