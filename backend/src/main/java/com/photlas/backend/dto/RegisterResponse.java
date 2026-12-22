package com.photlas.backend.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.photlas.backend.entity.User;

import java.time.LocalDateTime;

public class RegisterResponse {
    private UserResponse user;
    private String token;

    /** Spec#163: 更新用トークン。アプリからのログインのときだけ本文に入れる */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    private String refreshToken;

    public RegisterResponse() {}

    public RegisterResponse(UserResponse user, String token) {
        this.user = user;
        this.token = token;
    }

    public RegisterResponse(UserResponse user, AppSessionTokens tokens) {
        this(user, tokens.token());
        this.refreshToken = tokens.refreshToken();
    }

    public String getRefreshToken() {
        return refreshToken;
    }

    public void setRefreshToken(String refreshToken) {
        this.refreshToken = refreshToken;
    }

    public UserResponse getUser() {
        return user;
    }

    public void setUser(UserResponse user) {
        this.user = user;
    }

    public String getToken() {
        return token;
    }

    public void setToken(String token) {
        this.token = token;
    }

    public static class UserResponse {
        private Long id;
        private String username;
        private String email;
        private Integer role;
        private String language;
        private LocalDateTime createdAt;
        private LocalDateTime updatedAt;

        public UserResponse() {}

        public UserResponse(User user) {
            this.id = user.getId();
            this.username = user.getUsername();
            this.email = user.getEmail();
            this.role = user.getRole();
            this.language = user.getLanguage();
            this.createdAt = user.getCreatedAt();
            this.updatedAt = user.getUpdatedAt();
        }

        // Getters and Setters
        public Long getId() {
            return id;
        }

        public void setId(Long id) {
            this.id = id;
        }

        public String getUsername() {
            return username;
        }

        public void setUsername(String username) {
            this.username = username;
        }

        public String getEmail() {
            return email;
        }

        public void setEmail(String email) {
            this.email = email;
        }

        public Integer getRole() {
            return role;
        }

        public void setRole(Integer role) {
            this.role = role;
        }

        public LocalDateTime getCreatedAt() {
            return createdAt;
        }

        public void setCreatedAt(LocalDateTime createdAt) {
            this.createdAt = createdAt;
        }

        public String getLanguage() {
            return language;
        }

        public void setLanguage(String language) {
            this.language = language;
        }

        public LocalDateTime getUpdatedAt() {
            return updatedAt;
        }

        public void setUpdatedAt(LocalDateTime updatedAt) {
            this.updatedAt = updatedAt;
        }
    }
}